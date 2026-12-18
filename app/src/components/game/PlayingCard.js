import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, fonts, gradients } from '../../theme';
import { noTranslateProps } from '../../utils/webTranslation';
import { CARD_ARTWORK, CARD_ARTWORK_ASPECT } from './cardArtwork';

export const CARD_SIZES = {
  xs: { w: 30, h: 42, rank: 12, pip: 14, radius: 6 },
  sm: { w: 42, h: 60, rank: 15, pip: 22, radius: 8 },
  md: { w: 58, h: 84, rank: 19, pip: 32, radius: 11 },
  lg: { w: 74, h: 106, rank: 24, pip: 42, radius: 13 },
  desktopSm: { w: 86, h: 122, rank: 28, pip: 48, radius: 14 },
  desktop: { w: 104, h: 148, rank: 34, pip: 58, radius: 16 },
  desktopLg: { w: 128, h: 182, rank: 41, pip: 70, radius: 19 },
};

const SUIT = {
  hearts: { glyph: '♥', color: colors.red },
  diamonds: { glyph: '♦', color: colors.orange },
  clubs: { glyph: '♣', color: colors.night },
  spades: { glyph: '♠', color: colors.deepPurple },
};

function CardBack({ s }) {
  return (
    <LinearGradient colors={gradients.cardBack} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
      <View style={[styles.backInner, { borderRadius: s.radius - 4 }]}>
        <Text style={[styles.backLogo, { fontSize: s.pip * 0.55 }]} allowFontScaling={false}>
          JB
        </Text>
        <Text style={{ fontSize: s.pip * 0.4, color: colors.yellow }} allowFontScaling={false}>
          ★
        </Text>
      </View>
    </LinearGradient>
  );
}

function CardIndices({ rank, suit, s, mini }) {
  return (
    <View testID="card-indices" style={mini ? styles.miniIndices : styles.corner}>
      <Text {...noTranslateProps} style={[styles.rank, { fontSize: s.rank, lineHeight: s.rank + 2, color: suit.color }]} allowFontScaling={false}>
        {rank}
      </Text>
      <Text {...noTranslateProps} style={[styles.symbol, { fontSize: mini ? s.pip : s.rank * 0.72, lineHeight: s.rank + 2, color: suit.color }]} allowFontScaling={false}>
        {suit.glyph}
      </Text>
    </View>
  );
}

const COURT_FACE = [colors.white, colors.cream];
const JOKER_FACE = ['#FFF8DD', '#CEF0BC'];

function Portrait({ source, rank, s, borderWidth, topInset, mini = false }) {
  const width = Math.min(s.w - 2 * borderWidth, (s.h - 2 * borderWidth - topInset) * CARD_ARTWORK_ASPECT);
  return (
    <Image
      testID={mini ? 'mini-joker-art' : `card-portrait-${rank}`}
      source={source}
      defaultSource={source}
      fadeDuration={0}
      resizeMode="contain"
      accessible={false}
      style={[styles.portrait, { width, height: width / CARD_ARTWORK_ASPECT }]}
    />
  );
}

function CardFace({ card, s, borderWidth }) {
  const mini = s.w < CARD_SIZES.sm.w;
  const joker = card.rank === 'JOKER';
  const suit = SUIT[card.suit] || SUIT.spades;
  const source = mini ? null : CARD_ARTWORK[card.rank];
  if (source) {
    return (
      <LinearGradient colors={joker ? JOKER_FACE : COURT_FACE} style={styles.fill}>
        <Portrait source={source} rank={card.rank} s={s} borderWidth={borderWidth} topInset={joker ? 0 : s.rank + 5} />
        {!joker && <CardIndices rank={card.rank} suit={suit} s={s} />}
      </LinearGradient>
    );
  }
  if (joker) {
    return (
      <View testID="mini-joker" style={[styles.fill, styles.miniJoker]}>
        <Portrait source={CARD_ARTWORK.JOKER} rank="JOKER" s={s} borderWidth={borderWidth} topInset={0} mini />
      </View>
    );
  }
  return (
    <View style={[styles.fill, styles.center, !mini && { paddingTop: s.rank + 4 }]}>
      <CardIndices rank={card.rank} suit={suit} s={s} mini={mini} />
      {!mini && (
        <Text {...noTranslateProps} style={{ fontSize: s.pip, color: suit.color }} allowFontScaling={false}>
          {suit.glyph}
        </Text>
      )}
    </View>
  );
}

/**
 * Cartoon playing card.
 * `card === null` or `faceDown` renders the back (server never sent the face).
 */
export default function PlayingCard({ card, faceDown = false, size = 'md', highlighted = false, style }) {
  const s = CARD_SIZES[size] || CARD_SIZES.md;
  const showBack = faceDown || !card;
  const miniJoker = !showBack && card.rank === 'JOKER' && s.w < CARD_SIZES.sm.w;
  const borderWidth = s.w < 40 ? 2 : 3;
  return (
    <View
      style={[
        styles.card,
        {
          width: s.w,
          height: s.h,
          borderRadius: s.radius,
          borderWidth,
          borderColor: miniJoker ? colors.gold : highlighted ? colors.yellow : colors.night,
        },
        highlighted && styles.glow,
        style,
      ]}
    >
      {showBack ? <CardBack s={s} /> : <CardFace card={card} s={s} borderWidth={borderWidth} />}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    backgroundColor: colors.white,
    shadowColor: colors.night,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 0,
    elevation: 4,
  },
  glow: { shadowColor: colors.yellow, shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', top: 2, left: 3, flexDirection: 'row', alignItems: 'center', gap: 2, direction: 'ltr' },
  miniJoker: { backgroundColor: '#07543F' },
  miniIndices: { alignItems: 'center' },
  portrait: { position: 'absolute', bottom: 0, alignSelf: 'center' },
  rank: { fontFamily: fonts.bold, writingDirection: 'ltr' },
  symbol: { writingDirection: 'ltr' },
  backInner: {
    flex: 1,
    margin: 4,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backLogo: { fontFamily: fonts.bold, color: colors.white },
});
