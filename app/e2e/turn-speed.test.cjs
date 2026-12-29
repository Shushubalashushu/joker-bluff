'use strict';

const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { promisify } = require('node:util');
const { chromium, webkit } = require('playwright');
const express = require('../../server/node_modules/express');
const { createGameServer } = require('../../server/src/index');
const { BotPlayer } = require('../../server/src/game/BotPlayer');
const { findWinningRank } = require('../../server/src/game/deck');
const { headers: [{ source: securityHeaderSource, headers: securityHeaders }] } = require('../vercel.json');
const securityHeaderPath = new RegExp(`^${securityHeaderSource}$`);

async function until(read, timeout = 6000) {
  const deadline = Date.now() + timeout;
  do {
    const value = read();
    if (value) return value;
    await wait(20);
  } while (Date.now() < deadline);
  assert.fail('expected game state did not arrive');
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}

const RULES_HEADINGS = {
  en: ['How to Play', 'The Goal', 'Set Up', 'Turn Flow', 'Lie Deye', 'What It Takes to Own the Table'],
  he: ['איך משחקים?', 'המטרה:', 'איך מתחילים?', 'מהלך התור:', 'Lie Deye:', 'מה צריך כדי לשלוט בשולחן?'],
};

async function checkRules(page, lang, { escape = false, live = false, whileOpen } = {}) {
  const [title, ...sections] = RULES_HEADINGS[lang];
  const trigger = button(page, title);
  if (escape) {
    await trigger.focus();
    await page.keyboard.press('Enter');
  } else await trigger.click();
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.waitFor();
  assert.deepEqual(await dialog.getByRole('heading').allTextContents(), [title, ...sections]);
  const heading = dialog.getByRole('heading', { name: sections[0], exact: true });
  assert.equal(await heading.evaluate((element) => getComputedStyle(element).textAlign), lang === 'he' ? 'right' : 'left');
  const ranks = dialog.locator('.notranslate[translate="no"]').filter({ hasText: /^J, Q, K, A$/ });
  assert.equal(await ranks.count(), 1);
  await dialog.getByText(lang === 'he' ? /אפשר אפילו להגיד ״קחו את הג׳וקר״/ : /You can even say “take the Joker\.”/).waitFor();
  if (live) await dialog.getByText(lang === 'he' ? 'שעון המשחק ממשיך לרוץ.' : 'The match clock keeps running.').waitFor();
  const finalHeading = dialog.getByRole('heading', { name: sections.at(-1), exact: true });
  await finalHeading.scrollIntoViewIfNeeded();
  const close = dialog.getByRole('button', { name: lang === 'he' ? 'סגירה' : 'Close', exact: true });
  const box = await close.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height);
  const lastBox = await finalHeading.boundingBox();
  assert.ok(lastBox && lastBox.y >= 0 && lastBox.y + lastBox.height <= page.viewportSize().height);
  await whileOpen?.();
  if (escape) await page.keyboard.press('Escape');
  else await close.click();
  await dialog.waitFor({ state: 'detached' });
  if (escape) await trigger.and(page.locator(':focus')).waitFor();
}

async function checkHomeRules(page, url, nickname) {
  const response = await page.goto(url);
  assert.match(response.headers()['content-security-policy'], /frame-ancestors 'none'/);
  await checkRules(page, 'en', { escape: page.viewportSize().width > 600 });
  await button(page, 'Switch language (English / Hebrew)').click();
  await checkRules(page, 'he');
  await button(page, 'החלפת שפה (אנגלית / עברית)').click();
  await page.getByRole('textbox', { name: 'Nickname' }).fill(nickname);
  await button(page, 'Private Game').click();
}

function countdown(page) {
  return page.getByRole('progressbar', { name: /seconds left|נותרו/ });
}

async function tryRejoiningInHebrew(page, code) {
  await button(page, 'משחק פרטי').click();
  await page.getByRole('textbox', { name: 'הזנת קוד חדר' }).fill(code);
  await button(page, 'הצטרפות').click();
}

async function shownSeconds(page) {
  const timer = countdown(page);
  await timer.waitFor();
  return Number((await timer.getAttribute('aria-label')).match(/\d+/)[0]);
}

// Set up a claimed second offer for a bot without waiting on opening moves.
function prepareSecondOffer(room) {
  for (let i = 0; i < 12; i++) {
    const { actorId, activeId, phase } = room.game;
    const botAsker = room.botBrains.has(activeId);
    const { hand, ranks, offers } = room.game.getStateFor(actorId);
    if (phase === 'DECISION' && botAsker && offers.length === 2) return;
    if (phase === 'REQUEST') room.act(actorId, 'request_card', { requestedRanks: [ranks[0]] });
    else if (phase === 'OFFER') {
      const owned = [...hand, ...offers.map((offer) => offer.card)];
      const card = hand.find((candidate) => !findWinningRank(owned.filter((other) => other !== candidate)));
      room.act(actorId, 'offer_card', { cardId: card.id, substituteRank: offers.length === 1 ? 'JOKER' : undefined });
    } else room.act(actorId, 'player_decision', { accept: !botAsker });
  }
  assert.fail('expected a bot to face a second offer');
}

function safeOffer(game) {
  const hand = game.hands.get(game.holderId);
  const owned = [...hand, ...game.offers.map(({ card }) => card)];
  const receiverHand = game.hands.get(game.activeId);
  return hand.find((card) => !findWinningRank(owned.filter((other) => other !== card)) &&
    !findWinningRank([...receiverHand, card].filter((candidate) => candidate.rank !== 'JOKER')));
}

function advanceToHolder(room, holder) {
  for (let i = 0; i < room.players.length && room.game.holderId !== holder; i++) {
    const { activeId, holderId, ranks } = room.game;
    room.act(activeId, 'request_card', { requestedRanks: [ranks[0]] });
    room.act(holderId, 'offer_card', { cardId: safeOffer(room.game).id });
    room.act(activeId, 'player_decision', { accept: true });
  }
  assert.equal(room.game.holderId, holder);
}

async function selectOfferCard(page, room, lang) {
  const { holderId, hands } = room.game;
  const card = safeOffer(room.game);
  const order = hands.get(holderId).map(({ id }) => id);
  const from = order.indexOf(card.id);
  const center = Math.floor((order.length - 1) / 2);
  [order[from], order[center]] = [order[center], order[from]];
  room.shuffleHand(holderId, order);

  const heSuits = { hearts: 'לב', diamonds: 'יהלום', clubs: 'תלתן', spades: 'עלה' };
  const name = card.rank === 'JOKER' ? (lang === 'he' ? "ג'וקר" : 'Joker')
    : lang === 'he' ? `\u2068${card.rank}\u2069 \u2068${heSuits[card.suit]}\u2069` : `${card.rank} of ${card.suit}`;
  const target = button(page, name);
  if (lang === 'he') await target.tap();
  else await target.click();
  await target.and(page.locator('[aria-pressed="true"]')).waitFor();
  return card;
}

async function checkDesktopHand(page, count, width) {
  const geometry = ({ count, width, report }) => {
    const cards = [...document.querySelectorAll('[data-testid="player-hand"] [role="button"]')];
    const controls = [...document.querySelectorAll('[data-testid="game-table"], [data-testid="game-actions"], [role="progressbar"]')];
    if (report) return {
      viewport: [innerWidth, innerHeight],
      cards: cards.map((node) => ({ width: getComputedStyle(node).width, bounds: node.getBoundingClientRect().toJSON() })),
      controls: controls.map((node) => ({ id: node.dataset.testid || node.role, bounds: node.getBoundingClientRect().toJSON() })),
    };
    if (cards.length !== count || controls.length !== 3) return false;
    const controlsBottom = Math.max(...controls.map((node) => node.getBoundingClientRect().bottom));
    return cards.every((card) => {
      const { top, left, right, bottom } = card.getBoundingClientRect();
      return parseFloat(getComputedStyle(card).width) >= width && top > controlsBottom &&
        left >= 0 && right <= innerWidth && bottom <= innerHeight;
    });
  };
  try {
    await page.waitForFunction(geometry, { count, width });
  } catch (error) {
    assert.fail(`Expected ${count} clear desktop cards at least ${width}px wide. ${JSON.stringify(await page.evaluate(geometry, { report: true }))}`);
  }
}

async function checkTableRing(page, expected) {
  const inspect = ({ opponents, phase, from, to, actor, cardCount, lang, report }) => {
    const node = (id) => document.querySelector(`[data-testid="${id}"]`);
    const box = (element) => element?.getBoundingClientRect();
    const seats = [...(node('opponent-arc')?.children || [])].map((element) => ({
      id: element.dataset.testid.slice('opponent-seat-'.length),
      bounds: box(element),
      badges: [...element.querySelectorAll('[data-testid^="seat-"]')].map(box),
    }));
    const timer = box(document.querySelector('[role="progressbar"]'));
    const table = box(node('game-table'));
    const actions = box(node('game-actions'));
    const local = box(node('local-seat'));
    const hand = [...(node('player-hand')?.querySelectorAll('[role="button"]') || [])].map(box);
    const exchange = node(`exchange-${phase}`);
    const originElement = node(`exchange-from-${from}`);
    const targetElement = node(`exchange-to-${to}`);
    const origin = box(originElement);
    const target = box(targetElement);
    const acting = node(`opponent-seat-${actor}`)?.querySelector('[data-testid="acting-seat-ring"]');
    const visibleHeight = visualViewport?.height ?? innerHeight;
    const inside = (rect) => rect && rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= visibleHeight;
    const tableViewport = node('table-viewport');
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    if (report) return { viewport: [innerWidth, innerHeight, visibleHeight], scroll: [tableViewport.clientHeight, tableViewport.scrollHeight], seats, table, timer, actions, local, hand, exchange: exchange?.textContent };
    return seats.length === opponents.length && hand.length === cardCount && inside(timer) && inside(table) &&
      inside(actions) && inside(local) && Math.abs((local.left + local.right) / 2 - innerWidth / 2) <= 1 &&
      hand.every((card) => inside(card) && card.top >= actions.bottom && card.top >= table.bottom) &&
      tableViewport.scrollHeight <= tableViewport.clientHeight + 1 && window.scrollY === 0 &&
      exchange && origin && target && (lang === 'he' ? target.right < origin.left : origin.right < target.left) &&
      exchange.children.length === 3 && !/[←→]/.test(exchange.textContent) &&
      getComputedStyle(originElement).backgroundColor === (phase === 'ask' ? 'rgb(46, 196, 182)' : 'rgb(255, 79, 163)') &&
      getComputedStyle(targetElement).backgroundColor === (phase === 'ask' ? 'rgb(255, 79, 163)' : 'rgb(46, 196, 182)') &&
      (!opponents.includes(actor) || acting) && seats[0].bounds.x > local.x && seats.at(-1).bounds.right < local.right &&
      seats[0].bounds.x > seats.at(-1).bounds.x &&
      seats[0].bounds.top > seats[Math.floor(seats.length / 2)].bounds.top &&
      Math.abs(seats[0].bounds.top - seats.at(-1).bounds.top) < 5 &&
      seats.every(({ id, bounds, badges }, i) => id === opponents[i] && inside(bounds) && bounds.top >= timer.bottom &&
        !overlaps(bounds, table) && (i === 0 || bounds.right <= seats[i - 1].bounds.left) &&
        badges.every((badge, j) => badge.left >= bounds.left && badge.right <= bounds.right &&
          (j === 0 || badges[j - 1].bottom <= badge.top)));
  };
  try {
    await page.waitForFunction(inspect, expected);
  } catch {
    assert.fail(`Table ring did not fit for ${JSON.stringify(expected)}. ${JSON.stringify(await page.evaluate(inspect, { ...expected, report: true }))}`);
  }
  return page.getByTestId('opponent-arc').locator(':scope > *').evaluateAll((seats) => seats.map((seat) => [seat.offsetLeft, seat.offsetTop]));
}

async function checkRejectionPill(page, lang) {
  await page.waitForFunction((locale) => {
    const toast = document.querySelector('[data-testid="status-toast"]');
    const text = toast?.querySelector('[data-testid="status-toast-text"]');
    const icon = toast?.querySelector('[data-testid="status-toast-icon"]');
    const expected = locale === 'he' ? 'את/ה דחה/תה את הצעה #1' : 'You rejected offer #1';
    if (text?.textContent.replace(/[\u2066-\u2069]/g, '') !== expected || icon?.textContent !== '✋') return false;
    const border = toast.getBoundingClientRect();
    const inside = (element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return top - border.top >= 7.5 && border.bottom - bottom >= 7.5 &&
        Math.abs((top + bottom) - (border.top + border.bottom)) < 1;
    };
    const cards = [...document.querySelectorAll('[data-testid="player-hand"] [role="button"]')];
    return getComputedStyle(toast).borderBottomColor === 'rgb(255, 210, 63)' && inside(text) && inside(icon) &&
      cards.length === 4 && cards.every((card) => card.getBoundingClientRect().bottom <= visualViewport.height);
  }, lang);
}

function expectedExchange(room, localId, from, to, phase, lang) {
  const name = (id) => {
    const player = room.players.find((entry) => entry.id === id);
    return player.botName?.[lang] ?? player.nickname;
  };
  const asking = phase === 'ask';
  if (lang === 'he') {
    const subject = localId === from ? 'את/ה' : name(from);
    if (asking) return `${subject} מבקש/ת ${localId === to ? 'ממך' : `מ־${name(to)}`}`;
    return `${subject} מוסר/ת ${localId === to ? 'לך' : `ל־${name(to)}`}`;
  }
  const subject = localId === from ? 'You' : name(from);
  const verb = asking ? (localId === from ? 'ask' : 'asks') : (localId === from ? 'pass to' : 'passes to');
  return `${subject} ${verb} ${localId === to ? 'you' : name(to)}`;
}

async function checkFanIndices(page, count) {
  await page.waitForFunction((expected) => {
    const cards = [...document.querySelectorAll('[data-testid="player-hand"] [role="button"]')].sort((a, b) => a.offsetLeft - b.offsetLeft);
    return cards.length === expected && cards.every((card, i) => {
      const indices = card.querySelector('[data-testid="card-indices"]');
      return Number(getComputedStyle(card).zIndex) === i + 1 && indices?.children.length === 2 &&
        [...indices.children].every((glyph) => {
          const { x, y, width, height } = glyph.getBoundingClientRect();
          return document.elementFromPoint(x + width / 2, y + height / 2)?.closest('[role="button"]') === card;
        });
    });
  }, count);
}

async function requestTwoRanks(page, room, lang, ranks) {
  const he = lang === 'he';
  const submit = button(page, he ? 'בקש/י' : 'Ask');
  const rankButton = (rank) => button(page, he ? `לבקש \u2068${rank}\u2069` : `Ask for ${rank}`);
  const third = rankButton(room.game.ranks.find((rank) => !ranks.includes(rank)));
  await submit.waitFor();
  assert.equal(await submit.isEnabled(), false);
  await rankButton(ranks[0]).tap();
  assert.equal(await submit.isEnabled(), true);
  await rankButton(ranks[1]).tap();
  assert.equal(await third.isEnabled(), false);
  await rankButton(ranks[1]).tap();
  assert.equal(await third.isEnabled(), true);
  await rankButton(ranks[1]).tap();
  for (const rank of ranks) assert.equal(await rankButton(rank).getAttribute('aria-pressed'), 'true');
  assert.equal(room.game.phase, 'REQUEST');
  await page.waitForFunction(() => {
    const height = visualViewport.height;
    const hand = [...document.querySelectorAll('[data-testid="player-hand"] [role="button"]')];
    const table = document.querySelector('[data-testid="table-viewport"]');
    return hand.length === 4 && hand.every((card) => card.getBoundingClientRect().bottom <= height) &&
      table.scrollHeight <= table.clientHeight + 1 && window.scrollY === 0;
  });
  await submit.tap();
  await until(() => room.game.phase === 'OFFER');
  assert.deepEqual(room.game.requestedRanks, ranks);
}

async function checkRankBubble(page, lang, ranks) {
  const he = lang === 'he';
  const expected = he ? `יש לך ${ranks.join(' או ')}?` : `Got a ${ranks.join(' or ')}?`;
  const bubble = page.getByTestId('requested-ranks');
  await bubble.waitFor();
  assert.equal((await bubble.textContent()).replace(/[\u2066-\u2069]/g, ''), expected);
  const [first, second] = await bubble.locator('[translate="no"]').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left));
  assert.ok(he ? first > second : first < second);
}

function arrangePortraits(room, playerId, ranks) {
  const { hands } = room.game;
  const hand = hands.get(playerId);
  for (const [slot, rank] of ranks.entries()) {
    if (hand[slot].rank === rank) continue;
    const source = [hand, ...[...hands.values()].filter((cards) => cards !== hand)].find((cards) =>
      cards.some((card, index) => card.rank === rank && (cards !== hand || index > slot)));
    const index = source.findIndex((card, i) => card.rank === rank && (source !== hand || i > slot));
    [hand[slot], source[index]] = [source[index], hand[slot]];
  }
  room.broadcast();
}

async function checkPortraits(scope, ranks) {
  for (const rank of ranks) {
    const portrait = scope.getByTestId(`card-portrait-${rank}`).first();
    await portrait.waitFor();
    await portrait.locator('img').evaluate((img) => img.decode());
    const geometry = await portrait.evaluate((node) => {
      const face = node.parentElement;
      const indices = face.querySelector('[data-testid="card-indices"]');
      return {
        bottom: node.offsetTop + node.offsetHeight,
        height: face.clientHeight,
        top: node.offsetTop,
        indicesBottom: indices ? indices.offsetTop + indices.offsetHeight : 0,
        protectedText: [...(indices?.querySelectorAll('[translate="no"].notranslate') ?? [])].map((text) => text.textContent),
      };
    });
    assert.ok(Math.abs(geometry.height - geometry.bottom) <= 1, `${rank} portrait should sit at the bottom edge`);
    assert.ok(geometry.top >= geometry.indicesBottom, `${rank} portrait must clear the indices`);
    if (rank !== 'JOKER') {
      assert.equal(geometry.protectedText[0], rank);
      assert.match(geometry.protectedText[1], /^[♠♥♦♣]$/);
    }
  }
}

async function checkRevealedPortrait(page, opponent, room, rank) {
  const { activeId, holderId, hands } = room.game;
  room.act(activeId, 'request_card', { requestedRanks: ['A'] });
  room.act(holderId, 'offer_card', { cardId: hands.get(holderId).find((card) => card.rank === rank).id });
  await checkPortraits(page.getByTestId('game-table'), [rank]);
  await opponent.getByTestId('game-table').getByText('JB', { exact: true }).waitFor();
  assert.equal(await opponent.getByTestId('game-table').getByTestId(`card-portrait-${rank}`).count(), 0);
  room.act(activeId, 'player_decision', { accept: true });
}

async function checkInvite(page, link, lang, { fallback = false } = {}) {
  const localized = lang === 'he';
  const share = page.getByRole('link', { name: localized ? 'שלח בוואטסאפ' : 'WhatsApp' });
  const copy = button(page, localized ? 'העתק קישור' : 'Copy Link');
  const copied = button(page, localized ? 'הועתק! ✓' : 'Copied! ✓');
  const shareUrl = new URL(await share.getAttribute('href'));
  assert.equal(shareUrl.origin, 'https://wa.me');
  assert.equal(shareUrl.pathname, '/');
  const message = shareUrl.searchParams.get('text');
  const roomCode = new URL(link).searchParams.get('room');
  assert.match(message, localized ? /קוד חדר/ : /Room code/);
  assert.ok(message.split('\n')[0].includes(roomCode));
  assert.equal(message.split('\n').at(-1), link);
  const [shareBox, copyBox] = await Promise.all([share.boundingBox(), copy.boundingBox()]);
  assert.ok(Math.abs(shareBox.y - copyBox.y) < 1);
  assert.ok(shareBox.x >= 0 && shareBox.x + shareBox.width <= page.viewportSize().width);
  assert.ok(copyBox.x >= 0 && copyBox.x + copyBox.width <= page.viewportSize().width);

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  if (fallback) {
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('denied')) });
    });
  }
  await copy.click();
  await copied.waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
  await copy.waitFor();

  await page.context().route('https://wa.me/**', (route) => route.fulfill({ status: 200, body: 'WhatsApp invite' }));
  const popupReady = page.waitForEvent('popup');
  await share.click();
  const popup = await popupReady;
  await popup.waitForLoadState();
  assert.equal(popup.url(), shareUrl.href);
  await popup.close();
  await page.context().unrouteAll();
}

function finishWithFourOfAKind(room) {
  const { activeId, holderId, hands, ranks } = room.game;
  const quad = ranks[0];
  const holderHand = hands.get(holderId);
  for (const [id, hand] of hands) {
    if (id === holderId) continue;
    for (const [index, card] of hand.entries()) {
      if (card.rank !== quad) continue;
      const swap = holderHand.findIndex((candidate) => candidate.rank !== quad);
      [hand[index], holderHand[swap]] = [holderHand[swap], hand[index]];
    }
  }
  if (room.game.phase === 'REQUEST') room.act(activeId, 'request_card', { requestedRanks: [quad] });
  room.act(holderId, 'offer_card', { cardId: holderHand.find((card) => card.rank !== quad).id });
  room.act(activeId, 'player_decision', { accept: true });
  assert.equal(room.game.result.winningRank, quad);
}

async function checkMobileResults(page, lang, count) {
  const dialog = page.getByRole('dialog');
  const scroll = dialog.getByTestId('revealed-hands');
  const summary = dialog.getByTestId('round-summary');
  const rows = dialog.getByTestId('revealed-hand');
  await scroll.waitFor();
  // Resizing a finished match can leave the desktop list mounted for a frame.
  await page.waitForFunction(() => document.querySelector('[data-testid="revealed-hands"]')?.clientWidth < 400);
  if (count > 4) await summary.waitFor({ state: 'attached' });
  assert.equal(await rows.locator('[data-testid^="card-portrait-"]').count(), 0);
  await checkResultDetails(page, lang, count === 4);
  assert.equal(await scroll.getAttribute('aria-label'), lang === 'he' ? 'הקלפים שנחשפו' : 'Revealed hands');
  assert.equal(await rows.count(), count);
  const headline = dialog.getByRole('heading');
  assert.equal(await headline.evaluate((node) => getComputedStyle(node).direction), lang === 'he' ? 'rtl' : 'ltr');
  const initialHeight = await scroll.evaluate((node) => node.clientHeight);
  const podium = dialog.getByTestId('round-podium');
  const back = await checkResultActions(page, lang);
  if (count === 4) {
    await back.click();
    await dialog.waitFor({ state: 'detached' });
    return;
  }
  assert.equal(await summary.evaluate((node) => getComputedStyle(node).opacity), '0');
  await page.waitForFunction(() => {
    const region = document.querySelector('[data-testid="revealed-hands"]').getBoundingClientRect();
    return [...document.querySelectorAll('[data-testid="revealed-hand"]')].filter((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.top >= region.top && bounds.bottom <= region.bottom;
    }).length >= 2;
  });

  await scroll.evaluate((node) => { node.scrollTop = 200; });
  try {
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('[data-testid="round-summary"]')).opacity) >= 0.99);
  } catch {
    const state = await scroll.evaluate((node) => ({
      offset: node.scrollTop, viewportHeight: node.clientHeight, contentHeight: node.scrollHeight,
      podiumHeight: node.querySelector('[data-testid="round-podium"]').offsetHeight,
    }));
    assert.fail(`Expected the mobile summary to appear while scrolling. ${JSON.stringify(state)}`);
  }
  assert.ok((await summary.boundingBox()).height < (await podium.boundingBox()).height / 2);
  const fullRows = await rows.evaluateAll((nodes) => {
    const region = document.querySelector('[data-testid="revealed-hands"]').getBoundingClientRect();
    const summaryBottom = document.querySelector('[data-testid="round-summary"]').getBoundingClientRect().bottom;
    return nodes.filter((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.top >= summaryBottom && bounds.bottom <= region.bottom;
    }).length;
  });
  assert.ok(fullRows >= 3, `only ${fullRows} full hands are visible while scrolling`);

  for (let i = 0; i < count; i++) {
    await page.waitForFunction((index) => {
      const node = document.querySelectorAll('[data-testid="revealed-hand"]')[index];
      const list = node.closest('[data-testid="revealed-hands"]');
      const viewport = list.getBoundingClientRect();
      list.scrollTop += node.getBoundingClientRect().top - viewport.top - 58;
      const bounds = node.getBoundingClientRect();
      const cards = [...node.querySelector('[data-testid="revealed-cards"]').children].map((card) => card.getBoundingClientRect());
      return bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1 && cards.length >= 4 &&
        cards.every((card) => card.top >= bounds.top + 4 && card.bottom <= bounds.bottom - 4);
    }, i);
  }
  for (const rank of ['J', 'Q', 'K', 'A']) {
    assert.ok(await scroll.locator('[translate="no"].notranslate').filter({ hasText: new RegExp(`^${rank}$`) }).count() >= 4);
  }
  await scroll.evaluate((node) => { node.scrollTop = 0; });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid="round-summary"]')).opacity === '0');
  assert.equal(await scroll.evaluate((node) => node.clientHeight), initialHeight);
  await back.click();
  await dialog.waitFor({ state: 'detached' });
}

async function checkResultDetails(page, lang, allVisible) {
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('round-outcome').locator('[translate="no"]').filter({ hasText: /^A$/ }).waitFor();
  const bonus = (await dialog.getByTestId('round-bonus').textContent()).replace(/[\u2066-\u2069]/g, '');
  assert.equal(bonus, lang === 'he' ? 'תוספת 1 אסימון Lie Deye' : '+1 Lie Deye token');
  const joker = dialog.getByTestId('mini-joker');
  await joker.waitFor({ state: 'attached' });
  assert.equal(await joker.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(7, 84, 63)');
  await joker.getByTestId('mini-joker-art').locator('img').evaluate((img) => img.decode());
  await page.waitForFunction(({ rtl, allVisible }) => {
    const list = document.querySelector('[data-testid="revealed-hands"]');
    const bounds = list.getBoundingClientRect();
    const rows = [...list.querySelectorAll('[data-testid="revealed-hand"]')];
    return (!allVisible || rows.length === 4) && rows.every((row) => {
      const rect = row.getBoundingClientRect();
      const who = row.querySelector('[data-testid="revealed-player"]').getBoundingClientRect();
      const cards = [...row.querySelector('[data-testid="revealed-cards"]').children].map((card) => card.getBoundingClientRect());
      return (!allVisible || (rect.top >= bounds.top && rect.bottom <= bounds.bottom && rect.bottom <= visualViewport.height)) &&
        cards.every((card) => (rtl ? card.right < who.left : card.left > who.right) && card.top >= rect.top + 4 && card.bottom <= rect.bottom - 4);
    });
  }, { rtl: lang === 'he', allVisible });
}

async function checkResultActions(page, lang) {
  const he = lang === 'he';
  const names = he ? ['משחק נוסף', 'יציאה מהלובי', 'חזרה ללובי'] : ['Play Again', 'Back to Lobby', 'Leave lobby'];
  await page.waitForFunction((labels) => {
    const buttons = [...document.querySelectorAll('[role="dialog"] [role="button"]')];
    const boxes = labels.map((label) => buttons.find((node) => node.getAttribute('aria-label') === label)?.getBoundingClientRect());
    if (!boxes.every((box) => box && box.height >= 44 && box.bottom <= innerHeight)) return false;
    const [primary, left, right] = boxes;
    return Math.abs(left.top - right.top) < 1 && left.right < right.left &&
      primary.bottom < left.top && Math.abs(primary.width - (right.right - left.left)) < 1;
  }, names);
  return button(page, he ? names[2] : names[1]);
}

async function checkDesktopResults(page, minimumRows) {
  const region = page.getByTestId('revealed-hands');
  await region.waitFor();
  const layout = ({ minimum, report }) => {
    const list = document.querySelector('[data-testid="revealed-hands"]');
    const viewport = list.getBoundingClientRect();
    const visible = [...list.querySelectorAll('[data-testid="revealed-hand"]')].filter((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
    }).length;
    return report ? { visible, list: viewport.toJSON(), window: [innerWidth, innerHeight] } : visible >= minimum && list.clientWidth >= 500;
  };
  try {
    await page.waitForFunction(layout, { minimum: minimumRows });
  } catch {
    assert.fail(`Expected ${minimumRows} visible hands. ${JSON.stringify(await page.evaluate(layout, { report: true }))}`);
  }
  assert.ok(await region.evaluate((node) => node.clientWidth >= 500));
  if (await region.getByTestId('revealed-hand').count() > minimumRows) {
    await region.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await page.waitForFunction(() => {
      const list = document.querySelector('[data-testid="revealed-hands"]');
      const row = [...list.querySelectorAll('[data-testid="revealed-hand"]')].at(-1).getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      return list.scrollTop > 0 && row.top >= viewport.top && row.bottom <= viewport.bottom;
    });
  }
}

let output;
let server;
let url;
let browser;

test.before(async () => {
  output = await mkdtemp(join(tmpdir(), 'jokerbluff-turn-speed-'));
  server = createGameServer();
  server.app.use(express.static(output, {
    setHeaders(response) {
      if (!securityHeaderPath.test(response.req.path)) return;
      for (const { key, value } of securityHeaders) response.setHeader(key, value);
    },
  }));
  server.httpServer.listen(0, '127.0.0.1');
  await once(server.httpServer, 'listening');
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
  const expo = join(dirname(require.resolve('expo/package.json')), 'bin', 'cli');
  await promisify(execFile)(process.execPath, [expo, 'export', '--clear', '--platform', 'web', '--max-workers', '4', '--output-dir', output], {
    cwd: dirname(__dirname),
    env: { ...process.env, CI: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_PUBLIC_SERVER_URL: url },
    timeout: 65000,
  });

  browser = await chromium.launch();
});

test.after(async () => {
  try {
    await browser?.close();
    await server?.close();
  } finally {
    if (output) await rm(output, { recursive: true, force: true });
  }
});

test('desktop and mobile players can moderate lobbies, declare substitutes, and keep playing in both languages', { timeout: 90000 }, async (t) => {
  const host = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  for (const page of [host, guest]) {
    page.setDefaultTimeout(6000);
    page.on('pageerror', (error) => errors.push(error.message));
  }

  await checkHomeRules(host, url, 'Host Tester');
  await button(host, 'Create Private Lobby').click();
  const desktopFast = host.getByRole('radio', { name: 'Fast · 15 seconds' });
  const desktopStandard = host.getByRole('radio', { name: 'Standard · 2 minutes' });
  await desktopStandard.waitFor();
  assert.equal(await desktopStandard.getAttribute('aria-checked'), 'true');
  await button(host, 'Private Game').waitFor({ state: 'detached' });
  await checkRules(host, 'en');
  const room = [...server.rooms.rooms.values()][0];

  await checkHomeRules(guest, url, 'Guest Tester');
  await guest.getByRole('textbox', { name: 'Enter room code' }).fill(room.code);
  await button(guest, 'Join').click();
  await guest.getByText('Standard · 2 minutes', { exact: true }).waitFor();
  await button(guest, 'Private Game').waitFor({ state: 'detached' });
  await button(guest, 'Switch language (English / Hebrew)').click();
  await guest.getByText(/רגיל.*2 דקות/).waitFor();
  assert.equal(await guest.getByRole('radio').count(), 0);
  await checkRules(guest, 'he');

  for (let strike = 1; strike <= 2; strike++) {
    await button(host, 'Manage Guest Tester').click();
    await host.getByRole('heading', { name: 'Manage Guest Tester' }).waitFor();
    await button(host, strike === 1 ? 'Kick' : 'Kick & Ban').click();
    await tryRejoiningInHebrew(guest, room.code);
    if (strike === 1) {
      await guest.getByText(/רגיל.*2 דקות/).waitFor();
      assert.equal(await host.getByRole('heading', { name: 'Banned Players' }).count(), 0);
    }
  }
  const joinDenied = guest.getByText('נחסמת מכניסה לחדר זה.');
  await joinDenied.waitFor();
  await host.getByRole('heading', { name: 'Banned Players' }).waitFor();
  await button(host, 'Unban Guest Tester').click();
  await host.getByRole('heading', { name: 'Banned Players' }).waitFor({ state: 'detached' });
  await button(guest, 'הצטרפות').click();
  await guest.getByText(/רגיל.*2 דקות/).waitFor();

  await desktopFast.click();
  await guest.getByText(/מהיר.*15 שניות/).waitFor();
  await desktopFast.and(host.locator('[aria-checked="true"]')).waitFor();
  await button(host, 'Switch language (English / Hebrew)').click();
  await host.setViewportSize({ width: 375, height: 667 });
  const mobileFast = host.getByRole('radio', { name: /מהיר.*15 שניות/ });
  const mobileStandard = host.getByRole('radio', { name: /רגיל.*2 דקות/ });
  await mobileFast.and(host.locator('[aria-checked="true"]')).waitFor();
  const box = await mobileStandard.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 375);
  await mobileStandard.click();
  await guest.getByText(/רגיל.*2 דקות/).waitFor();

  await button(host, 'ניהול השחקן \u2068Guest Tester\u2069').click();
  const hebrewBan = button(host, 'חסימה');
  await hebrewBan.waitFor();
  const banBox = await hebrewBan.boundingBox();
  assert.ok(banBox && banBox.x >= 0 && banBox.x + banBox.width <= 375);
  await hebrewBan.click();
  await tryRejoiningInHebrew(guest, room.code);
  await joinDenied.waitFor();
  await host.getByRole('heading', { name: 'שחקנים חסומים' }).waitFor();
  await button(host, 'החלפת שפה (אנגלית / עברית)').click();
  await host.getByRole('heading', { name: 'Banned Players' }).waitFor();
  await host.setViewportSize({ width: 1280, height: 800 });
  await button(host, 'Switch language (English / Hebrew)').click();
  await host.getByRole('heading', { name: 'שחקנים חסומים' }).waitFor();
  await host.setViewportSize({ width: 375, height: 667 });
  await button(host, 'ביטול חסימה של \u2068Guest Tester\u2069').click();
  await host.getByRole('heading', { name: 'שחקנים חסומים' }).waitFor({ state: 'detached' });
  await button(guest, 'הצטרפות').click();
  await guest.getByText(/רגיל.*2 דקות/).waitFor();

  for (let i = 0; i < 2; i++) {
    await button(host, 'הוספת בוט').click();
    await until(() => room.players.length === 3 + i);
  }
  room.botDelay = () => 20000;
  await button(host, 'התחלת משחק!').click();
  for (const page of [host, guest]) {
    const seconds = await shownSeconds(page);
    assert.ok(seconds >= 115 && seconds <= 120, `standard countdown: ${seconds}s`);
    await countdown(page).getByText(/^(2:00|1:5[5-9])$/).waitFor();
  }
  assert.equal(room.game.phaseDuration, 120000);
  const standardGame = room.game;
  const matchId = room.lifecycleId;
  const sockets = room.players.filter(({ isBot }) => !isBot).map(({ id }) => server.sessions.socketIdOf(id));
  await host.setViewportSize({ width: 1280, height: 800 });
  await button(host, 'התחלת משחק!').waitFor({ state: 'detached' });
  await button(host, 'החלפת שפה (אנגלית / עברית)').click();
  const secondsBeforeHelp = await shownSeconds(host);
  await checkRules(host, 'en', { escape: true, live: true, whileOpen: () => wait(1200) });
  assert.ok(await shownSeconds(host) < secondsBeforeHelp);
  await checkRules(guest, 'he', { live: true });
  assert.equal(room.game, standardGame);
  assert.equal(room.lifecycleId, matchId);
  assert.deepEqual(room.players.filter(({ isBot }) => !isBot).map(({ id }) => server.sessions.socketIdOf(id)), sockets);
  const handOrder = () => standardGame.getStateFor(room.hostId).hand.map(({ id }) => id).join(',');
  const beforeShuffle = handOrder();
  await button(host, 'Shuffle my hand').click();
  await until(() => handOrder() !== beforeShuffle);
  await button(host, 'Switch language (English / Hebrew)').click();

  host.once('dialog', (dialog) => dialog.accept());
  await button(host, 'סיום המשחק לכולם').click();
  delete room.botDelay;
  for (const page of [host, guest]) await countdown(page).waitFor({ state: 'detached' });
  await mobileFast.click();
  await guest.getByText(/מהיר.*15 שניות/).waitFor();
  const events = [];
  const publish = room.transport.toRoom;
  t.mock.method(room.transport, 'toRoom', (code, event, payload) => {
    if (event === 'game_event') events.push(payload);
    publish(code, event, payload);
  });
  const thinkDelay = BotPlayer.prototype.thinkDelay;
  t.mock.method(BotPlayer.prototype, 'thinkDelay', function (state, budget) {
    // Sample a reproducible tail from the actual Fast-mode distribution.
    const rolls = state.phase === 'DECISION' && state.offers.length === 2 ? [0.01, 0.93] : [0.99, 0.50];
    return thinkDelay.call(this, state, budget, () => rolls.shift());
  });
  // Keep a human-to-human exchange adjacent, with bots available for the following turns.
  room.setupRandom = () => 0.999999;
  room.botDelay = () => 14000;
  await button(host, 'התחלת משחק!').click();
  for (const page of [host, guest]) {
    const seconds = await shownSeconds(page);
    assert.ok(seconds >= 10 && seconds <= 15, `fast countdown: ${seconds}s`);
  }
  assert.equal(room.game.phaseDuration, 15000);

  await button(host, 'התחלת משחק!').waitFor({ state: 'detached' });
  await host.setViewportSize({ width: 1280, height: 800 });
  await button(host, 'החלפת שפה (אנגלית / עברית)').click();
  advanceToHolder(room, room.hostId);
  const { activeId: guestId, ranks: [requested, alternative] } = room.game;
  await button(guest, `לבקש \u2068${requested}\u2069`).tap();
  await button(guest, 'בקש/י').tap();
  const englishToggle = host.getByRole('switch', { name: "I don't have it" });
  await englishToggle.click();
  assert.equal(await button(host, `Declare ${requested} instead`).count(), 0);
  const firstCard = await selectOfferCard(host, room, 'en');
  assert.equal(await button(host, 'Offer face-down').isEnabled(), false);
  await button(host, 'Declare Joker instead').click();
  await button(host, 'Offer face-down').click();
  await until(() => room.game.offers[0]?.card.id === firstCard.id);
  await guest.getByText(/הצעה.*אין לי.*קחו.*ג'וקר\u2069 במקום/).waitFor();
  const englishDeclaration = host.getByText(/Offer 1 · I don’t have .* Take Joker instead/);
  await englishDeclaration.waitFor();
  assert.equal(await englishDeclaration.locator('[translate="no"]').textContent(), requested);
  await button(guest, 'דוחה').tap();
  await englishToggle.and(host.locator('[aria-checked="false"]')).waitFor();
  await selectOfferCard(host, room, 'en');
  await button(host, 'Offer face-down').click();
  await guest.getByText(/הצעה.*הנה/).waitFor();
  assert.deepEqual(room.game.offers.map(({ declaration }) => declaration.substituteRank), ['JOKER', null]);
  await button(guest, 'לדחות שני').tap();
  await button(host, 'Select a card').waitFor();
  assert.equal(await englishToggle.count(), 0);
  await selectOfferCard(host, room, 'en');
  await button(host, 'Force this card!').click();
  await until(() => room.game.holderId === guestId);
  assert.equal(room.game.lastTransfer.declaration, null);

  room.act(room.game.activeId, 'request_card', { requestedRanks: [requested] });
  await guest.getByRole('switch', { name: 'אין לי את הקלף' }).tap();
  const mobileRank = button(guest, `להכריז על \u2068${alternative}\u2069 במקום`);
  await mobileRank.waitFor();
  const rankBox = await mobileRank.boundingBox();
  assert.ok(rankBox && rankBox.x >= 0 && rankBox.x + rankBox.width <= 390);
  assert.equal(await mobileRank.locator('[translate="no"]').textContent(), alternative);
  await mobileRank.tap();
  await selectOfferCard(guest, room, 'he');
  await button(guest, 'הצע הפוך').tap();
  await host.getByText(new RegExp(`Offer 1 · I don’t have ${requested}\\. Take ${alternative} instead`)).waitFor();
  room.act(room.game.activeId, 'player_decision', { accept: true });

  const botGiver = room.game.seats.at(-1);
  advanceToHolder(room, botGiver);
  room.botBrains.set(botGiver, new BotPlayer('bluffer', () => 0));
  room.botDelay = () => 50;
  await button(host, `Ask for ${requested}`).click();
  await button(host, 'Ask').click();
  await host.getByText(/Offer 1 · I don’t have .* Take Joker instead/).waitFor();
  assert.ok(events.some((event) => event.playerId === botGiver && event.declaration?.substituteRank === 'JOKER'));
  await button(host, 'Take it').click();
  await until(() => room.game.phase === 'REQUEST');
  delete room.botDelay;

  prepareSecondOffer(room);
  const { actorId, phaseStartedAt, deadline } = room.game;
  const offerEvents = events.length;
  await countdown(guest).getByText(/^[345]$/).waitFor({ timeout: 12500 });
  const botMove = await until(() => events.slice(offerEvents).find(({ type, playerId, toId }) =>
    (type === 'card_transferred' && toId === actorId) ||
    (playerId === actorId && (type === 'lie_deye_used' || type === 'offer_rejected'))));
  assert.ok(botMove.at - phaseStartedAt >= 10000, 'tense reply went past the old fast-mode cap');
  assert.ok(botMove.at < deadline - 1000, 'bot replied with time left on the Fast clock');
  assert.ok(events.every(({ type }) => type !== 'timeout'));

  const gameBeforeLeave = room.game;
  const previousHost = room.hostId;
  await button(host, 'Switch language (English / Hebrew)').click();
  host.once('dialog', (dialog) => dialog.accept());
  await button(host, 'יציאה מהמשחק').click();
  await button(host, 'משחק פרטי').waitFor();
  await button(guest, 'סיום המשחק לכולם').waitFor();
  const replacement = await until(() => room.players.find((player) => player.id === previousHost && player.isBot));
  await guest.getByText(replacement.botName.he, { exact: true }).first().waitFor();
  assert.equal(room.game, gameBeforeLeave);
  assert.equal(room.players.length, 4);

  await tryRejoiningInHebrew(host, room.code);
  await host.getByText(/לא ניתן להצטרף ללובי הזה/).waitFor();

  room.disconnectGraceMs = 30;
  await guest.close();
  await until(() => room.game === null && room.isEmpty);
  assert.deepEqual(errors, []);
});

test('private hosts can kick during play, then unban a returning device in either language', { timeout: 90000 }, async (t) => {
  const mobileBrowser = process.env.JOKER_WEBKIT ? await webkit.launch() : browser;
  if (mobileBrowser !== browser) t.after(() => mobileBrowser.close());
  for (const lang of ['en', 'he']) {
    const he = lang === 'he';
    const hostName = `Room Host ${lang}`;
    const guestName = `Guest ${lang}`;
    const mobile = { viewport: { width: 390, height: 640 }, isMobile: true, hasTouch: true };
    const host = await mobileBrowser.newPage(mobile);
    const guest = await mobileBrowser.newPage(mobile);
    t.after(() => Promise.all([host.close(), guest.close()]));
    const errors = [];
    for (const page of [host, guest]) {
      page.setDefaultTimeout(6000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Nickname' }).fill(page === host ? hostName : guestName);
      await button(page, 'Private Game').click();
    }
    await button(host, 'Create Private Lobby').click();
    const room = await until(() => [...server.rooms.rooms.values()].find((entry) => entry.nicknameOf(entry.hostId) === hostName));
    await guest.getByRole('textbox', { name: 'Enter room code' }).fill(room.code);
    await button(guest, 'Join').click();
    await guest.getByText('Standard · 2 minutes', { exact: true }).waitFor();
    const guestId = room.players.find((player) => player.id !== room.hostId).id;
    if (he) {
      for (const page of [host, guest]) {
        await button(page, 'Private Game').waitFor({ state: 'detached' });
        await button(page, 'Switch language (English / Hebrew)').click();
      }
    }
    for (let i = 0; i < 2; i++) {
      await button(host, he ? 'הוספת בוט' : 'Add Bot').click();
      await until(() => room.players.length === i + 3);
    }
    room.setupRandom = () => 0.999999;
    const manage = (name) => he ? `ניהול השחקן \u2068${name}\u2069` : `Manage ${name}`;
    const waiting = he ? 'לובי פרטי' : 'Private Lobby';
    const bannedTitle = he ? 'שחקנים חסומים' : 'Banned Players';
    const joinButton = he ? 'הצטרפות' : 'Join';
    const openJoin = async () => {
      await button(guest, he ? 'משחק פרטי' : 'Private Game').click();
      await guest.getByRole('textbox', { name: he ? 'הזנת קוד חדר' : 'Enter room code' }).fill(room.code);
      await button(guest, joinButton).click();
    };
    const checkVisibleHand = () => host.waitForFunction(() => {
      const cards = [...document.querySelectorAll('[data-testid="player-hand"] [role="button"]')];
      return cards.length >= 4 && cards.every((card) => card.getBoundingClientRect().bottom <= visualViewport.height);
    });
    const seat = host.getByTestId(`opponent-seat-${guestId}`);
    for (const strike of [1, 2]) {
      room.botDelay = () => 20000;
      await button(host, he ? 'התחלת משחק!' : 'Start Game!').click();
      await Promise.all([countdown(host).waitFor(), countdown(guest).waitFor()]);
      const game = room.game;
      const seats = game.seats;
      advanceToHolder(room, seats[(seats.indexOf(guestId) + seats.length - 1) % seats.length]);
      assert.equal(game.activeId, guestId);
      assert.equal(await button(guest, manage(hostName)).count(), 0);
      await checkVisibleHand();
      const original = await seat.evaluate((node) => [node.offsetLeft, node.offsetTop]);
      const trigger = seat.getByRole('button', { name: manage(guestName), exact: true });
      await trigger.tap();
      const dialog = host.getByRole('dialog');
      await dialog.getByText(he ? /הסרה [12] מתוך 2/ : /Kick [12] of 2/).waitFor();
      assert.match(await dialog.innerText(), new RegExp(he ? `הסרה ${strike} מתוך 2` : `Kick ${strike} of 2`));
      await dialog.getByText(he ? /בוט ישחק במקומו/ : /A bot will finish this round/).waitFor();
      if (strike === 1) {
        await dialog.getByRole('button', { name: he ? 'ביטול' : 'Cancel', exact: true }).tap();
        assert.equal(room.players.find(({ id }) => id === guestId).isBot, undefined);
        await trigger.tap();
      }
      const step = room.game.step;
      room.botDelay = () => 1200;
      const action = he ? strike === 1 ? 'הוצאה' : 'הוצאה וחסימה' : strike === 1 ? 'Kick' : 'Kick & Ban';
      await dialog.getByRole('button', { name: action, exact: true }).tap();
      const notice = strike === 1
        ? he ? 'הוסרת מהחדר על ידי מנהל החדר. הסרה נוספת תחסום אותך מחדר זה.' : 'You were removed by the room host. One more removal will ban you from this room.'
        : he ? 'נחסמת מחדר זה על ידי מנהל החדר.' : 'You have been banned from this room by the host.';
      await guest.getByRole('alert').filter({ hasText: notice }).waitFor();
      await seat.getByText('🤖', { exact: true }).waitFor();
      assert.deepEqual(await seat.evaluate((node) => [node.offsetLeft, node.offsetTop]), original);
      assert.equal(await trigger.count(), 0);
      await host.getByTestId('status-toast-text').filter({ hasText: he ? /תפס את המקום/ : /took .* seat/ }).waitFor();
      await until(() => game.step > step);
      assert.equal(room.game, game);
      await checkVisibleHand();
      host.once('dialog', (prompt) => prompt.accept());
      await button(host, he ? 'סיום המשחק לכולם' : 'End game for everyone').tap();
      await host.getByText(waiting, { exact: true }).waitFor();
      assert.equal(room.players.some((player) => player.id === guestId), false);
      if (strike === 1) {
        assert.equal(await host.getByRole('heading', { name: bannedTitle }).count(), 0);
        await openJoin();
        await guest.getByText(waiting, { exact: true }).waitFor();
      }
    }

    const storedClientId = await guest.evaluate(() => {
      const key = '@jokerbluff/profile';
      const saved = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...saved, token: null }));
      return saved.clientId;
    });
    assert.match(storedClientId, /^[a-f0-9-]{36}$/i);
    await guest.reload();
    await openJoin();
    await guest.getByText(he ? 'נחסמת מכניסה לחדר זה.' : 'You are banned from this room.').waitFor();
    await host.getByRole('heading', { name: bannedTitle }).waitFor();
    await button(host, he ? `ביטול חסימה של \u2068${guestName}\u2069` : `Unban ${guestName}`).tap();
    await host.getByRole('heading', { name: bannedTitle }).waitFor({ state: 'detached' });
    await button(guest, joinButton).tap();
    await guest.getByText(waiting, { exact: true }).waitFor();
    const freshId = room.players.find(({ nickname }) => nickname === guestName).id;
    assert.notEqual(freshId, guestId);
    assert.equal(room.kickCounts.has(storedClientId), false);
    assert.deepEqual(errors, []);
  }
});

test('desktop and mobile card artwork fits hands, revealed offers and bilingual results', { timeout: 45000 }, async () => {
  const errors = [];
  const mobile = await browser.newPage({ viewport: { width: 375, height: 610 }, isMobile: true, hasTouch: true });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  for (const page of [mobile, desktop]) {
    page.setDefaultTimeout(6000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Nickname' }).fill(page === mobile ? 'Mobile Host' : 'Desktop Guest');
    await button(page, 'Private Game').click();
  }
  await button(mobile, 'Create Private Lobby').click();
  const layoutRoom = await until(() => [...server.rooms.rooms.values()].find((entry) => entry.nicknameOf(entry.hostId) === 'Mobile Host'));
  await desktop.getByRole('textbox', { name: 'Enter room code' }).fill(layoutRoom.code);
  await button(desktop, 'Join').click();
  await desktop.getByText('Standard · 2 minutes', { exact: true }).waitFor();
  for (let i = 0; i < 2; i++) {
    await button(mobile, 'Add Bot').click();
    await until(() => layoutRoom.players.length === i + 3);
  }
  layoutRoom.setupRandom = () => 0.999999;
  layoutRoom.botDelay = () => 20000;
  await button(mobile, 'Start Game!').click();
  await countdown(desktop).waitFor();

  advanceToHolder(layoutRoom, layoutRoom.hostId);
  const desktopId = layoutRoom.game.activeId;
  const desktopHand = desktop.getByTestId('player-hand');
  const mobileHand = mobile.getByTestId('player-hand');
  const portraitRanks = ['J', 'Q', 'K', 'JOKER'];
  arrangePortraits(layoutRoom, desktopId, portraitRanks);
  await checkDesktopHand(desktop, 4, 128);
  await checkPortraits(desktopHand, portraitRanks);
  await desktop.setViewportSize({ width: 1280, height: 690 });
  await checkDesktopHand(desktop, 4, 104);
  const mobileCard = mobile.getByTestId('player-hand').getByRole('button').first();
  assert.equal(await mobileCard.evaluate((card) => getComputedStyle(card).width), '42px');

  arrangePortraits(layoutRoom, layoutRoom.hostId, [...portraitRanks, 'A']);
  await checkPortraits(mobileHand, portraitRanks);
  await checkRevealedPortrait(mobile, desktop, layoutRoom, 'J');
  arrangePortraits(layoutRoom, desktopId, [...portraitRanks, 'A']);
  layoutRoom.act(layoutRoom.game.activeId, 'request_card', { requestedRanks: ['A'] });
  await checkDesktopHand(desktop, 5, 104);
  await checkPortraits(desktopHand, portraitRanks);
  await desktop.setViewportSize({ width: 1440, height: 860 });
  await selectOfferCard(desktop, layoutRoom, 'en');
  await checkDesktopHand(desktop, 5, 128);

  finishWithFourOfAKind(layoutRoom);
  await checkDesktopResults(desktop, 4);
  assert.equal(await desktop.getByTestId('round-summary').count(), 0);
  await mobile.setViewportSize({ width: 1280, height: 690 });
  await checkDesktopResults(mobile, 4);
  await checkResultActions(mobile, 'en');
  await mobile.setViewportSize({ width: 375, height: 610 });
  await checkMobileResults(mobile, 'en', 4);
  await button(mobile, 'Add Bot').waitFor();
  for (const page of [mobile, desktop]) {
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Switch language (English / Hebrew)"]').length === 1);
    await button(page, 'Switch language (English / Hebrew)').click();
    await page.waitForFunction(() => document.documentElement.lang === 'he');
  }
  while (layoutRoom.players.length < 8) layoutRoom.addBot(layoutRoom.hostId);
  layoutRoom.startGame(layoutRoom.hostId);
  await countdown(mobile).waitFor();
  advanceToHolder(layoutRoom, layoutRoom.hostId);
  arrangePortraits(layoutRoom, desktopId, portraitRanks);
  await checkPortraits(desktopHand, portraitRanks);
  arrangePortraits(layoutRoom, layoutRoom.hostId, [...portraitRanks, 'A']);
  await checkPortraits(mobileHand, portraitRanks);
  await checkRevealedPortrait(mobile, desktop, layoutRoom, 'Q');
  arrangePortraits(layoutRoom, desktopId, [...portraitRanks, 'A']);
  await checkPortraits(desktopHand, portraitRanks);
  finishWithFourOfAKind(layoutRoom);
  await mobile.setViewportSize({ width: 1280, height: 760 });
  await checkDesktopResults(mobile, 4);
  await checkResultActions(mobile, 'he');
  await mobile.setViewportSize({ width: 375, height: 610 });
  await checkMobileResults(mobile, 'he', 8);
  assert.deepEqual(errors, []);
});

test('two-rank requests and short portrait decisions fit in both languages', { timeout: 90000 }, async (t) => {
  const mobileBrowser = process.env.JOKER_WEBKIT ? await webkit.launch() : browser;
  if (mobileBrowser !== browser) t.after(() => mobileBrowser.close());
  for (const count of [4, 6, 8]) {
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 690 } });
    const viewport = count === 4 ? { width: 390, height: 640 } : { width: 375, height: count === 6 ? 620 : 667 };
    const mobile = await mobileBrowser.newPage({ viewport, isMobile: true, hasTouch: true });
    for (const [page, nickname] of [[desktop, `Arc Host ${count}`], [mobile, `Arc Guest ${count}`]]) {
      page.setDefaultTimeout(5000);
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Nickname' }).fill(nickname);
      await button(page, 'Private Game').click();
    }
    await button(desktop, 'Create Private Lobby').click();
    const room = await until(() => [...server.rooms.rooms.values()].find((entry) => entry.nicknameOf(entry.hostId) === `Arc Host ${count}`));
    await mobile.getByRole('textbox', { name: 'Enter room code' }).fill(room.code);
    await button(mobile, 'Join').click();
    await mobile.getByText('Standard · 2 minutes', { exact: true }).waitFor();
    const guestId = room.players.find(({ id }) => id !== room.hostId).id;
    while (room.players.length < count) room.addBot(room.hostId);
    let setupDraw = 0;
    room.setupRandom = () => setupDraw++ === 0 ? 0.6 : 0.999999;
    room.botDelay = () => 20000;
    await button(desktop, 'Start Game!').click();
    await countdown(desktop).waitFor();
    assert.notDeepEqual(room.game.seats, room.players.map(({ id }) => id));
    advanceToHolder(room, room.hostId);
    assert.equal(room.game.activeId, guestId);

    const check = async (phase, lang) => {
      const { holderId, activeId, actorId, hands } = room.game;
      return Promise.all([[desktop, room.hostId], [mobile, guestId]].map(async ([page, id]) => {
        const order = room.game.seats;
        const own = order.indexOf(id);
        const opponents = Array.from({ length: count - 1 }, (_, offset) => order[(own + count - 1 - offset) % count]);
        const from = phase === 'ask' ? activeId : holderId;
        const to = phase === 'ask' ? holderId : activeId;
        const phrase = expectedExchange(room, id, from, to, phase, lang);
        await page.waitForFunction(({ phase, phrase }) => {
          const exchange = document.querySelector(`[data-testid="exchange-${phase}"]`);
          return exchange?.getAttribute('aria-label')?.replace(/[\u2066-\u2069]/g, '') === phrase;
        }, { phase, phrase });
        await page.getByTestId('seat-role-GIVER').getByText(lang === 'he' ? 'נותן' : 'GIVER', { exact: true }).waitFor();
        await page.getByTestId('seat-role-ASKER').getByText(lang === 'he' ? 'מבקש' : 'ASKER', { exact: true }).waitFor();
        assert.equal(await page.getByTestId('game-table').getByText(/↺|נגד כיוון השעון|Counter-clockwise/).count(), 0);
        if (phase === 'ask' && id === actorId) assert.equal(opponents[0], holderId);
        if (phase === 'ask' && id === holderId) assert.equal(opponents.at(-1), activeId);
        return checkTableRing(page, { opponents, phase, from, to, actor: actorId, cardCount: hands.get(id).length, lang });
      }));
    };
    const switchLanguage = async (from) => {
      const label = from === 'he' ? 'החלפת שפה (אנגלית / עברית)' : 'Switch language (English / Hebrew)';
      for (const page of [desktop, mobile]) await button(page, label).click();
    };

    arrangePortraits(room, room.hostId, ['A', 'K', 'Q', 'J', 'A']);
    const english = await check('ask', 'en');
    await checkFanIndices(desktop, 5);
    await checkDesktopHand(desktop, 5, 104);
    await desktop.setViewportSize({ width: 1440, height: 860 });
    await checkDesktopHand(desktop, 5, 128);
    const wideEnglish = await check('ask', 'en');
    await switchLanguage('en');
    assert.deepEqual(await check('ask', 'he'), wideEnglish);
    await desktop.setViewportSize({ width: 1280, height: 690 });
    await desktop.waitForFunction(() => getComputedStyle(document.querySelector('[data-testid="player-hand"] [role="button"]')).width === '104px');
    assert.deepEqual(await check('ask', 'he'), english);
    await checkFanIndices(desktop, 5);

    const rank = room.game.ranks[0];
    const requestedRanks = ['Q', 'J'];
    await requestTwoRanks(mobile, room, 'he', requestedRanks);
    await check('pass', 'he');
    await checkRankBubble(mobile, 'he', requestedRanks);
    await desktop.getByTestId('action-prompt').getByText(/רוצה.*Q.*או.*J/).waitFor();
    const substituteToggle = desktop.getByRole('switch', { name: 'אין לי את הקלף' });
    await substituteToggle.click();
    for (const requested of requestedRanks) assert.equal(await button(desktop, `להכריז על \u2068${requested}\u2069 במקום`).count(), 0);
    await substituteToggle.click();
    room.act(room.hostId, 'offer_card', { cardId: safeOffer(room.game).id, substituteRank: 'JOKER' });
    await button(mobile, 'לוקח/ת!').waitFor();
    await button(mobile, 'דוחה').waitFor();
    await button(mobile, 'Lie Deye').waitFor();
    await check('pass', 'he');
    await switchLanguage('he');
    await button(mobile, 'Take it').waitFor();
    await button(mobile, 'Reject').waitFor();
    await button(mobile, 'Lie Deye').waitFor();
    await check('pass', 'en');
    if (count <= 6) {
      await button(mobile, 'Lie Deye').click();
      const minimize = button(mobile, 'Minimize Lie Deye analysis');
      await minimize.click();
      await minimize.waitFor({ state: 'detached' });
      await check('pass', 'en');
    }
    room.act(guestId, 'player_decision', { accept: false });
    if (count === 4) {
      await checkRejectionPill(mobile, 'en');
      await button(mobile, 'Switch language (English / Hebrew)').click();
      await checkRejectionPill(mobile, 'he');
      await button(mobile, 'החלפת שפה (אנגלית / עברית)').click();
    }
    room.act(room.hostId, 'offer_card', { cardId: safeOffer(room.game).id });
    await button(mobile, 'Take 2nd').waitFor();
    await checkRankBubble(mobile, 'en', requestedRanks);
    await mobile.getByText('Offer 2 · Here is a Q or J.', { exact: true }).waitFor();
    await check('pass', 'en');
    await switchLanguage('en');
    await button(mobile, 'לקחת שני').waitFor();
    await mobile.getByText(/הנה.*Q.*או.*J\u2069\./).waitFor();
    await check('pass', 'he');
    room.act(guestId, 'player_decision', { accept: true, offerIndex: 0 });
    await check('ask', 'he');
    await checkDesktopHand(desktop, 4, 104);
    if (count === 4) {
      const observerAsk = room.game.activeId;
      room.act(observerAsk, 'request_card', { requestedRanks: [rank] });
      await check('pass', 'he');
      await switchLanguage('he');
      await check('pass', 'en');
      room.act(guestId, 'offer_card', { cardId: safeOffer(room.game).id });
      room.act(observerAsk, 'player_decision', { accept: true });
      await check('ask', 'en');
      await switchLanguage('en');
      const order = room.game.seats;
      advanceToHolder(room, order[(order.indexOf(room.hostId) + count - 1) % count]);
      arrangePortraits(room, room.hostId, ['A', 'K', 'Q', 'J']);
      await check('ask', 'he');
      const prompt = await desktop.getByTestId('action-prompt').boundingBox();
      const rankButton = await desktop.getByTestId('game-actions').getByRole('button').last().boundingBox();
      const felt = await desktop.getByTestId('game-table').boundingBox();
      const controls = await desktop.getByTestId('game-actions').boundingBox();
      assert.ok(prompt.x >= rankButton.x + rankButton.width);
      assert.equal(felt.width, controls.width);
      assert.equal(felt.x, controls.x);
      await checkFanIndices(desktop, 4);
      for (const lang of ['he', 'en']) {
        finishWithFourOfAKind(room);
        await Promise.all([checkResultDetails(desktop, lang, true), checkResultDetails(mobile, lang, true)]);
        if (lang === 'he') {
          room.startGame(room.hostId, { rematch: true });
          await desktop.getByRole('dialog').waitFor({ state: 'detached' });
          await mobile.getByRole('dialog').waitFor({ state: 'detached' });
          await switchLanguage('he');
          advanceToHolder(room, room.hostId);
          await requestTwoRanks(mobile, room, 'en', requestedRanks);
          await checkRankBubble(mobile, 'en', requestedRanks);
        }
      }
    } else if (count === 6) {
      finishWithFourOfAKind(room);
      await mobile.getByRole('dialog').waitFor();
      room.startGame(room.hostId, { rematch: true });
      await Promise.all([desktop, mobile].map((page) => page.getByRole('dialog').waitFor({ state: 'detached' })));
      await switchLanguage('he');
      advanceToHolder(room, room.hostId);
      await requestTwoRanks(mobile, room, 'en', requestedRanks);
      await checkRankBubble(mobile, 'en', requestedRanks);
      room.act(room.hostId, 'offer_card', { cardId: safeOffer(room.game).id });
      await mobile.getByText('Offer 1 · Here is a Q or J.', { exact: true }).waitFor();
      await check('pass', 'en');
      room.act(guestId, 'player_decision', { accept: true });
      finishWithFourOfAKind(room);
      await mobile.getByRole('dialog').waitFor();
    }
    await Promise.all([desktop.close(), mobile.close()]);
  }
});

test('desktop and mobile players can send, copy and open private-room invites in both languages', { timeout: 45000 }, async () => {
  const desktop = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  const mobile = await browser.newPage({ viewport: { width: 320, height: 660 }, isMobile: true, hasTouch: true });
  await desktop.goto(url);
  await desktop.getByRole('textbox', { name: 'Nickname' }).fill('Invite Host');
  await button(desktop, 'Private Game').click();
  await button(desktop, 'Create Private Lobby').click();
  const room = await until(() => [...server.rooms.rooms.values()].find((entry) => entry.nicknameOf(entry.hostId) === 'Invite Host'));
  const link = `${url}/?room=${room.code}`;
  await checkInvite(desktop, link, 'en');

  await mobile.goto(link);
  const entry = mobile.getByRole('textbox', { name: 'Enter room code' });
  await entry.waitFor();
  assert.equal(await entry.inputValue(), room.code);
  await button(mobile, 'Join').click();
  await mobile.getByRole('link', { name: 'WhatsApp' }).waitFor();
  assert.equal(mobile.url(), `${url}/`);
  await checkInvite(mobile, link, 'en');

  for (const page of [desktop, mobile]) {
    await button(page, 'Switch language (English / Hebrew)').click();
    await checkInvite(page, link, 'he', { fallback: page === desktop });
  }

  await mobile.getByLabel('יציאה מהלובי', { exact: true }).click();
  await button(mobile, 'משחק פרטי').waitFor();
  await mobile.goto(link);
  const hebrewEntry = mobile.getByRole('textbox', { name: 'הזנת קוד חדר' });
  await hebrewEntry.waitFor();
  assert.equal(await hebrewEntry.inputValue(), room.code);
  await button(mobile, 'הצטרפות').click();
  await mobile.getByRole('link', { name: 'שלח בוואטסאפ' }).waitFor();
  assert.equal(mobile.url(), `${url}/`);
  await desktop.close();
  await mobile.close();
});
