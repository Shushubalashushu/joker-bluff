import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { ZoomIn, FadeIn } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import PlayingCard, { CARD_SIZES } from './PlayingCard';
import { SEAT_COLORS } from './OpponentSeat';
import OfferDeclaration from './OfferDeclaration';
import { PHASES } from '../../constants/events';
import { useI18n } from '../../i18n';
import { rich } from '../../i18n/rich';
import { colors, fonts, gradients } from '../../theme';
import { noTranslateProps } from '../../utils/webTranslation';

const FELT_BORDER = 4;
const FELT_PADDING = 6;
const INNER_BORDER = 2;
const INNER_PADDING = 8;

function OfferSlot({ number, offer, forcedSlot, showFace, cardSize, width, available }) {
  const { t, textStyle } = useI18n();
  const s = CARD_SIZES[cardSize] || CARD_SIZES.md;
  if (!offer) {
    return (
      <View style={[styles.slotCol, { width }]}>
        <View style={[styles.emptySlot, { width: s.w, height: s.h, borderRadius: s.radius }]}>
          <Text style={[styles.slotNumber, { fontSize: s.rank + 4 }]}>{number}</Text>
        </View>
        <Text style={[styles.slotLabel, forcedSlot && styles.forcedLabel, textStyle]} numberOfLines={1} adjustsFontSizeToFit>
          {forcedSlot ? t('table.forced') : t('table.offerN', { n: number })}
        </Text>
      </View>
    );
  }
  const rejected = offer.status === 'rejected' && !available;
  return (
    <View style={[styles.slotCol, { width }]}>
      <Animated.View entering={ZoomIn.springify().damping(12)} style={rejected && styles.rejectedCard}>
        {/* Holder sees their own face-down cards (unless Anti-spy is on); everyone else gets null from the server */}
        <PlayingCard card={showFace ? offer.card : null} size={cardSize} highlighted={available || offer.status === 'pending'} />
        {rejected && (
          <View style={styles.stamp}>
            <Text style={styles.stampText}>✗</Text>
          </View>
        )}
        {offer.lieDeyeUsed && (
          <View style={styles.eyeBadge} accessibilityLabel={t('table.a11yLieDeye')}>
            <Text style={styles.eyeText}>👁️</Text>
          </View>
        )}
      </Animated.View>
      <Text style={[styles.slotLabel, (available || forcedSlot) && styles.forcedLabel, textStyle]} numberOfLines={1} adjustsFontSizeToFit>
        {available ? t('table.offerN', { n: number }) : rejected ? t('table.rejected') : forcedSlot ? t('table.forced') : t('table.pending')}
      </Text>
    </View>
  );
}

/**
 * Center felt: who's trading with whom, the requested rank, and the
 * 3 face-down offer slots (slot 3 = forced, auto-accepted).
 * `concealed` (Anti-spy) also hides the holder's own offered faces.
 */
export default function TableArea({ game, nameOf, myId, cardSize = 'md', width, concealed = false, compact = false, wide = false, shortDecision = false }) {
  const { t, textStyle, isRTL } = useI18n();
  const arrow = isRTL ? 'arrow-back' : 'arrow-forward';
  const asking = game.phase === PHASES.REQUEST;
  const from = asking ? game.activeId : game.holderId;
  const to = asking ? game.holderId : game.activeId;
  const fromRole = asking ? 'ASKER' : 'GIVER';
  const toRole = asking ? 'GIVER' : 'ASKER';
  const displayName = (id) => id === myId ? t('common.you') : nameOf(id);
  const isHolderView = myId === game.holderId;
  const choosing = myId === game.activeId && game.phase === PHASES.DECISION && game.offers.length === 2;
  const slotGap = compact || width < 235 ? 6 : 14;
  const feltPadding = compact ? 4 : FELT_PADDING;
  const cardWidth = (width - 2 * (FELT_BORDER + feltPadding + INNER_BORDER + INNER_PADDING + slotGap)) / game.maxOffers;
  const fittedSize = [cardSize, 'sm', 'xs'].find((size) => CARD_SIZES[size].w <= cardWidth) ?? 'xs';
  const slotWidth = shortDecision ? 37 : Math.max(CARD_SIZES[fittedSize].w, Math.min(cardWidth, CARD_SIZES.sm.w));
  const declarations = game.offers.filter(({ declaration }) => declaration);
  const inline = wide || shortDecision;
  const pairDeclarations = !wide && width >= 330 && declarations.length === 2;
  const declarationList = declarations.length > 0 && (
    <View style={[styles.declarations, pairDeclarations && styles.declarationPair]}>
      {declarations.map(({ number, declaration }) => (
        <OfferDeclaration key={number} declaration={declaration} number={number} style={[styles.declaration, shortDecision && styles.declarationShort, pairDeclarations && styles.declarationHalf]} />
      ))}
    </View>
  );

  return (
    <LinearGradient colors={gradients.felt} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={[styles.felt, { padding: feltPadding }]}>
      <View style={[styles.inner, compact && styles.innerCompact]}>
        <View style={[styles.tableBody, inline && styles.innerInline, shortDecision && styles.innerShortDecision]}>
          <View style={inline ? styles.tableInfoInline : styles.tableInfo}>
            <View style={[styles.heading, compact && styles.headingCompact]}>
              <View
                style={[styles.tradeRow, isRTL && styles.tradeRTL]}
                testID={asking ? 'exchange-ask' : 'exchange-pass'}
                accessibilityLabel={t(asking ? 'table.a11yAsks' : 'table.a11yPasses', { from: nameOf(from), to: nameOf(to) })}
              >
                <Text testID={`exchange-from-${from}`} style={[styles.tradeName, { backgroundColor: SEAT_COLORS[fromRole] }, textStyle]} numberOfLines={1} ellipsizeMode="tail">{displayName(from)}</Text>
                <Ionicons testID={`exchange-arrow-${isRTL ? 'left' : 'right'}`} name={arrow} size={13} color={colors.yellow} />
                <Text style={[styles.directionLabel, textStyle]}>{t(asking ? 'table.ask' : 'table.pass')}</Text>
                <Ionicons name={arrow} size={13} color={colors.yellow} />
                <Text testID={`exchange-to-${to}`} style={[styles.tradeName, { backgroundColor: SEAT_COLORS[toRole] }, textStyle]} numberOfLines={1} ellipsizeMode="tail">{displayName(to)}</Text>
              </View>
              {wide && (
                <View style={[styles.turnOrder, isRTL && styles.tradeRTL]} accessibilityLabel={t('table.counterClockwise')}>
                  <Text style={[styles.directionLabel, textStyle]}>{t('table.counterClockwise')}</Text>
                  <Text style={styles.turnArrow}>↺</Text>
                </View>
              )}
              {!!game.requestedRank && (
                <Animated.View entering={FadeIn} key={`ask-${game.turn}`} style={styles.bubble}>
                  <Text style={[styles.bubbleText, compact && { fontSize: 14 }, textStyle]}>
                    {rich(t('table.gotAny'), { rank: <Text {...noTranslateProps} style={styles.bubbleRank}>{game.requestedRank}</Text> })}
                  </Text>
                </Animated.View>
              )}
            </View>
            {wide && declarationList}
          </View>

          <View style={[styles.slots, { gap: slotGap }]}>
            {[1, 2, 3].map((n) => (
              <OfferSlot
                key={n}
                number={n}
                offer={game.offers[n - 1]}
                forcedSlot={n === game.maxOffers}
                showFace={isHolderView && !concealed}
                cardSize={fittedSize}
                width={slotWidth}
                available={choosing && n <= 2}
              />
            ))}
          </View>
        </View>
        {!wide && declarationList}
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  felt: {
    borderRadius: 36,
    borderWidth: FELT_BORDER,
    borderColor: colors.night,
    shadowColor: colors.night,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 0,
    elevation: 6,
  },
  inner: {
    borderRadius: 30,
    borderWidth: INNER_BORDER,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.5)',
    paddingVertical: 10,
    paddingHorizontal: INNER_PADDING,
    alignItems: 'center',
    gap: 8,
  },
  innerCompact: { paddingVertical: 3, gap: 4 },
  tableBody: { alignSelf: 'stretch', alignItems: 'center', gap: 4 },
  innerInline: { flexDirection: 'row', justifyContent: 'center', gap: 16 },
  innerShortDecision: { gap: 6 },
  tableInfo: { alignSelf: 'stretch' },
  tableInfoInline: { flexBasis: '56%', flexShrink: 1, minWidth: 0, justifyContent: 'center', gap: 4 },
  heading: { alignSelf: 'stretch', alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  headingCompact: { gap: 5 },
  tradeRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '92%' },
  tradeRTL: { flexDirection: 'row-reverse' },
  tradeName: {
    flexShrink: 1, minWidth: 0, maxWidth: 91, overflow: 'hidden',
    fontFamily: fonts.bold, color: colors.night, fontSize: 13, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2,
  },
  directionLabel: { fontFamily: fonts.bold, fontSize: 11, color: colors.cream },
  turnOrder: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  turnArrow: { fontSize: 17, color: colors.cream },
  bubble: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: colors.night,
    paddingHorizontal: 8,
    paddingVertical: 1,
    maxWidth: '100%',
  },
  bubbleText: { fontFamily: fonts.semibold, fontSize: 16, color: colors.night },
  declarations: { alignSelf: 'stretch', gap: 4 },
  declarationPair: { flexDirection: 'row' },
  declarationHalf: { flex: 1, minWidth: 0 },
  declarationShort: { fontSize: 12, lineHeight: 14 },
  declaration: {
    alignSelf: 'stretch',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontFamily: fonts.semibold,
    fontSize: 13,
    backgroundColor: colors.cream,
    color: colors.night,
    textAlign: 'center',
  },
  bubbleRank: { fontFamily: fonts.bold, color: colors.pink, fontSize: 20 },
  slots: { flexDirection: 'row', marginTop: 2 },
  slotCol: { alignItems: 'center', gap: 4 },
  emptySlot: {
    borderWidth: 3,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotNumber: { fontFamily: fonts.bold, color: 'rgba(255,255,255,0.6)' },
  slotLabel: { width: '100%', textAlign: 'center', fontFamily: fonts.bold, fontSize: 11, color: colors.white },
  forcedLabel: { color: colors.yellow },
  rejectedCard: { opacity: 0.6, transform: [{ rotate: '-6deg' }] },
  stamp: {
    position: 'absolute',
    top: '28%',
    alignSelf: 'center',
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.red,
    borderWidth: 3,
    borderColor: colors.night,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stampText: { color: colors.white, fontFamily: fonts.bold, fontSize: 20, marginTop: -2 },
  eyeBadge: {
    position: 'absolute',
    top: -8,
    right: -8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.yellow,
    borderWidth: 2,
    borderColor: colors.night,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeText: { fontSize: 12 },
});
