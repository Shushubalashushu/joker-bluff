import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import CartoonButton from '../common/CartoonButton';
import { PHASES } from '../../constants/events';
import { useI18n } from '../../i18n';
import OfferDecisionButtons from './OfferDecisionButtons';
import OfferDeclaration from './OfferDeclaration';
import RequestedRanks from './RequestedRanks';
import { rich } from '../../i18n/rich';
import { colors, fonts, gradients } from '../../theme';
import { noTranslateProps } from '../../utils/webTranslation';

function RankPicker({ ranks, onPick, disabled, compact, substitute = false, selected, maxSelected }) {
  const { t } = useI18n();
  return (
    <View style={[styles.rankRow, !substitute && styles.requestRanks]}>
      {ranks.map((r) => {
        const joker = r === 'JOKER';
        const label = joker ? t('hand.joker') : r;
        const pressedRank = selected.includes(r);
        const unavailable = disabled || (!pressedRank && selected.length === maxSelected);
        return (
          <Pressable
            key={r}
            disabled={unavailable}
            onPress={() => onPick(r)}
            style={({ pressed }) => [
              styles.rankChip,
              compact && styles.rankChipCompact,
              pressedRank && styles.rankChipSelected,
              pressed && styles.rankChipPressed,
              unavailable && styles.rankUnavailable,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t(substitute ? 'declaration.a11yPick' : 'action.a11yAskRank', { rank: label })}
            accessibilityState={{ disabled: unavailable }}
            aria-pressed={pressedRank}
          >
            <Text {...(joker ? {} : noTranslateProps)} style={[styles.rankText, compact && { fontSize: 18 }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AskRanks({ ranks, holderName, onRequest, busy, wide, compact }) {
  const { t, isRTL, textStyle, alignStart } = useI18n();
  const [selected, setSelected] = useState([]);

  function toggle(rank) {
    setSelected((current) => {
      if (current.includes(rank)) return current.filter((value) => value !== rank);
      return current.length < 2 ? [...current, rank] : current;
    });
  }

  return (
    <>
      <View testID="action-prompt" style={[styles.askPrompt, wide ? styles.widePrompt : styles.askPromptRow, isRTL && (wide ? styles.rtlPrompt : styles.panelRTL)]}>
        <Text style={[styles.title, styles.askPromptTitle, compact && styles.titleCompact, wide ? alignStart : textStyle]} numberOfLines={1}>
          {t('action.askFor', { name: holderName })}
        </Text>
        <Text style={[styles.sub, wide ? alignStart : textStyle]}>{t('action.pickRanks')}</Text>
      </View>
      <View style={styles.requestControls}>
        <RankPicker ranks={ranks} onPick={toggle} disabled={busy} compact selected={selected} maxSelected={2} />
        <CartoonButton title={t('action.ask')} size="compact" disabled={!selected.length} loading={busy} onPress={() => onRequest(selected)} />
      </View>
    </>
  );
}

/**
 * 👁️ Lie Deye strip shown to the ASKER while they decide.
 * Shows the wallet (balance) and how many of the 3 per-game uses remain.
 */
function LieDeyeBar({ game, busy, onUse, onOpen, compact, shortPortrait }) {
  const { t, textStyle } = useI18n();
  const wallet = game.lieDeyeWallet || { balance: 0, usedThisGame: 0, maxPerGame: 3, usesLeft: 0 };
  const alreadyUsed = !!game.lieDeye; // spent on THIS offer -> stats are available
  const capReached = wallet.usedThisGame >= wallet.maxPerGame;
  const reason = capReached
    ? t('ld.maxReached', { max: wallet.maxPerGame })
    : wallet.balance <= 0
    ? t('ld.noTokens')
    : t('ld.usesLeft', { count: wallet.usesLeft });

  return (
    <View style={[styles.ldRow, compact && styles.ldRowCompact]}>
      <View style={styles.ldTokens} accessibilityLabel={t('ld.a11yTokens', { count: wallet.balance })}>
        {Array.from({ length: wallet.maxPerGame }, (_, i) => {
          const spent = i < wallet.usedThisGame;
          return (
            <Animated.View key={i} entering={ZoomIn.delay(i * 60)} style={[styles.token, shortPortrait && styles.tokenPortrait, spent && styles.tokenSpent]}>
              <Text style={[styles.tokenEye, shortPortrait && styles.tokenEyePortrait]}>{spent ? '✖️' : '👁️'}</Text>
            </Animated.View>
          );
        })}
        <View style={styles.ldMeta}>
          <Text style={styles.ldBalance}>×{wallet.balance}</Text>
          <Text style={[styles.ldReason, textStyle]} numberOfLines={1}>
            {reason}
          </Text>
        </View>
      </View>
      {alreadyUsed ? (
        <CartoonButton title={t('ld.var')} size={shortPortrait ? 'compact' : 'sm'} gradient={gradients.blue} lipColor={colors.darkBlue} onPress={onOpen} />
      ) : (
        <CartoonButton
          title={t('ld.title')}
          size={shortPortrait ? 'compact' : 'sm'}
          gradient={gradients.gold}
          lipColor={colors.darkOrange}
          textStyle={{ color: colors.night, textShadowColor: 'transparent' }}
          disabled={busy || !game.canUseLieDeye}
          onPress={onUse}
        />
      )}
    </View>
  );
}

function SubstituteToggle({ armed, onToggle, disabled }) {
  const { t, textStyle } = useI18n();
  return (
    <Pressable
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="switch"
      aria-checked={armed}
      aria-disabled={disabled}
      accessibilityLabel={t('declaration.toggle')}
      style={({ pressed }) => [styles.noCard, armed && styles.noCardOn, pressed && styles.noCardPressed, disabled && { opacity: 0.5 }]}
    >
      <Text>💬</Text>
      <View style={styles.noCardTextCol}>
        <Text style={[styles.noCardTitle, armed && { color: colors.white }, textStyle]}>
          {t('declaration.toggle')}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Context-sensitive controls. What you see depends on your role this turn:
 *   ACTIVE (asker)  -> pick a rank, then Accept / Reject offers 1 & 2 (+ Lie Deye)
 *   HOLDER (giver)  -> choose a card to offer (tap + button, or drag up)
 *                      (+ optional substitute declaration)
 *   everyone else   -> isolated / muted spectator message
 */
export default function ActionPanel({
  game,
  myId,
  nameOf,
  selectedCardId,
  busy,
  requestKey,
  onRequest,
  onOffer,
  onDecide,
  onLieDeye,
  onOpenLieDeye,
  choosingSubstitute,
  substituteRank,
  onToggleSubstitute,
  onPickSubstitute,
  compact = false,
  wideWidth,
  shortPortrait = false,
}) {
  const { t, textStyle, isRTL, alignStart } = useI18n();
  const wide = !!wideWidth;
  const promptText = wide ? alignStart : textStyle;
  const isActive = myId === game.activeId;
  const isHolder = myId === game.holderId;
  const holderName = nameOf(game.holderId);
  const activeName = nameOf(game.activeId);
  const offerNumber = game.offers.length;
  const pendingOffer = game.offers[offerNumber - 1];
  const hl = (s) => <Text style={styles.hl}>{s}</Text>;

  let content;

  if (game.phase === PHASES.REQUEST && isActive) {
    content = (
      <AskRanks key={requestKey} ranks={game.ranks} holderName={holderName} onRequest={onRequest} busy={busy} compact={compact} wide={wide} />
    );
  } else if (game.phase === PHASES.OFFER && isHolder) {
    const nextNumber = offerNumber + 1;
    const final = nextNumber === game.maxOffers;
    const armed = !final && choosingSubstitute;
    const title = selectedCardId
      ? final
        ? t('action.forceCard')
        : t('action.offerFaceDown')
      : t('action.selectCard');
    content = (
      <>
        <View testID="action-prompt" style={[styles.prompt, wide && styles.widePrompt, wide && isRTL && styles.rtlPrompt]}>
          <Text style={[styles.title, compact && styles.titleCompact, promptText]}>
            {rich(t('action.wants', { name: activeName }), { ranks: <RequestedRanks ranks={game.requestedRanks} style={styles.hl} /> })}
          </Text>
          {armed && substituteRank ? (
            <OfferDeclaration declaration={{ requestedRanks: game.requestedRanks, substituteRank }} style={[styles.sub, styles.claimSub]} />
          ) : (
            <Text style={[styles.sub, final && styles.warn, armed && styles.claimSub, promptText]}>
              {armed ? t('declaration.pick') : final ? t('action.finalOffer') : t('action.offerHint', { n: nextNumber })}
            </Text>
          )}
        </View>
        {armed && (
          <RankPicker
            ranks={[...game.ranks.filter((rank) => !game.requestedRanks.includes(rank)), 'JOKER']}
            substitute
            selected={substituteRank ? [substituteRank] : []}
            onPick={onPickSubstitute}
            disabled={busy}
            compact
          />
        )}
        <View style={[styles.offerRow, wide && styles.wideOfferRow]}>
          {!final && <SubstituteToggle armed={armed} onToggle={onToggleSubstitute} disabled={busy} />}
          <CartoonButton
            title={title}
            size={shortPortrait ? 'compact' : 'sm'}
            gradient={armed ? gradients.blue : final ? gradients.danger : gradients.primary}
            lipColor={armed ? colors.darkBlue : final ? colors.darkRed : colors.darkOrange}
            disabled={!selectedCardId || (armed && !substituteRank)}
            loading={busy}
            onPress={() => onOffer(selectedCardId)}
            style={styles.flex}
          />
        </View>
      </>
    );
  } else if (game.phase === PHASES.DECISION && isActive) {
    content = (
      <>
        <View testID="action-prompt" style={[styles.prompt, wide && styles.widePrompt, wide && isRTL && styles.rtlPrompt]}>
          {!(compact && offerNumber === 2) && (
            <Text style={[styles.title, compact && styles.titleCompact, promptText]}>
              {t('action.offerFrom', { n: offerNumber, name: holderName })}
              {pendingOffer?.lieDeyeUsed ? ' 👁️' : ''}
            </Text>
          )}
          {(offerNumber === 2 || !compact) && (
            <Text style={[styles.sub, offerNumber === 2 && styles.warn, promptText]}>
              {t(offerNumber === 2 ? 'action.rejectWarn' : 'action.bluffQ')}
            </Text>
          )}
        </View>
        <View style={[styles.decisionControls, wide && styles.wideDecisionControls]}>
          <LieDeyeBar game={game} busy={busy} onUse={onLieDeye} onOpen={onOpenLieDeye} compact={compact} shortPortrait={shortPortrait} />
          <View style={wide && styles.flex}>
            <OfferDecisionButtons offerCount={offerNumber} onDecide={onDecide} busy={busy || !pendingOffer} compact={compact || wide} shortPortrait={shortPortrait} />
          </View>
        </View>
      </>
    );
  } else if (isActive || isHolder) {
    const waitingOn = game.actorId === game.holderId ? holderName : activeName;
    const frozen = game.phase === PHASES.DECISION && pendingOffer?.lieDeyeUsed;
    content = (
      <Text style={[styles.waiting, textStyle]}>
        {frozen ? '👁️ ' : '⏳ '}
        {frozen
          ? rich(t('action.lieDeyeOnYou'), { name: hl(waitingOn) })
          : rich(t('action.waitingFor'), { name: hl(waitingOn) })}
      </Text>
    );
  } else {
    content = (
      <View style={styles.isolatedRow}>
        <Text style={styles.isolatedIcon}>🔇</Text>
        <Text style={[styles.isolatedText, textStyle]}>{rich(t('action.mutedTrading'), { a: hl(holderName), b: hl(activeName) })}</Text>
      </View>
    );
  }

  return (
    <Animated.View
      entering={FadeIn}
      testID="game-actions"
      key={`${game.phase}-${game.turn}-${offerNumber}`}
      style={[
        styles.panel,
        compact && styles.panelCompact,
        compact && game.phase === PHASES.DECISION && isActive && offerNumber === 2 && styles.panelChoice,
        shortPortrait && styles.panelPortrait,
        wide && [styles.panelWide, { width: wideWidth }, isRTL && styles.panelRTL],
      ]}
    >
      {content}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: {
    marginHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 22,
    borderWidth: 3,
    borderColor: colors.night,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 8,
    minHeight: 64,
    justifyContent: 'center',
  },
  panelCompact: { paddingVertical: 7, gap: 6, minHeight: 52, borderRadius: 18 },
  panelChoice: { paddingVertical: 4, gap: 4 },
  panelPortrait: { paddingVertical: 3, paddingHorizontal: 8, gap: 4, minHeight: 42 },
  panelWide: { alignSelf: 'center', marginHorizontal: 0, flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 4, minHeight: 56 },
  panelRTL: { flexDirection: 'row-reverse' },
  prompt: { alignItems: 'center', gap: 2 },
  widePrompt: { maxWidth: 220, alignItems: 'flex-start' },
  rtlPrompt: { alignItems: 'flex-end' },
  decisionControls: { alignSelf: 'stretch', gap: 6 },
  wideDecisionControls: { flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexBasis: 470, maxWidth: 720 },
  title: { fontFamily: fonts.bold, fontSize: 17, color: colors.night, textAlign: 'center' },
  titleCompact: { fontSize: 15 },
  sub: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted, textAlign: 'center' },
  warn: { color: colors.red },
  hl: { fontFamily: fonts.bold, color: colors.purple },
  rankRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  askPrompt: { maxWidth: '100%', alignItems: 'center' },
  askPromptRow: { flexDirection: 'row', gap: 8 },
  askPromptTitle: { flexShrink: 1 },
  requestControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, maxWidth: '100%' },
  requestRanks: { flexShrink: 1, gap: 5 },
  rankUnavailable: { opacity: 0.5 },
  rankChip: {
    minWidth: 48,
    height: 52,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: colors.night,
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.night,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.4,
    shadowRadius: 0,
    elevation: 3,
  },
  rankChipCompact: { minWidth: 44, height: 44 },
  rankChipSelected: { borderColor: colors.darkBlue, backgroundColor: colors.cream },
  rankChipPressed: { transform: [{ translateY: 3 }], shadowOpacity: 0 },
  rankText: { fontFamily: fonts.bold, fontSize: 22, color: colors.night, writingDirection: 'ltr' },
  offerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch' },
  wideOfferRow: { width: 250, alignSelf: 'center' },
  flex: { flex: 1 },
  waiting: { fontFamily: fonts.semibold, fontSize: 16, color: colors.night, textAlign: 'center' },
  isolatedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  isolatedIcon: { fontSize: 22 },
  isolatedText: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 14, color: colors.night },
  // Player claim
  noCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 48,
    paddingHorizontal: 8,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: colors.blue,
    backgroundColor: colors.white,
  },
  noCardOn: { backgroundColor: colors.blue, borderColor: colors.night },
  noCardPressed: { transform: [{ translateY: 2 }] },
  noCardTextCol: { maxWidth: 104 },
  noCardTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.night },
  claimSub: { color: colors.blue },
  // Lie Deye
  ldRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.night,
    borderRadius: 14,
    paddingVertical: 5,
    paddingLeft: 8,
    paddingRight: 5,
  },
  ldTokens: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  ldRowCompact: { paddingVertical: 2 },
  token: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.yellow,
    borderWidth: 2,
    borderColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenSpent: { backgroundColor: 'rgba(255,255,255,0.15)', borderColor: 'rgba(255,255,255,0.25)' },
  tokenEye: { fontSize: 14 },
  tokenPortrait: { width: 22, height: 22 },
  tokenEyePortrait: { fontSize: 12 },
  ldMeta: { marginLeft: 4, flexShrink: 1 },
  ldBalance: { fontFamily: fonts.bold, color: colors.yellow, fontSize: 14, lineHeight: 16 },
  ldReason: { fontFamily: fonts.regular, color: colors.cream, fontSize: 10, opacity: 0.85 },
});
