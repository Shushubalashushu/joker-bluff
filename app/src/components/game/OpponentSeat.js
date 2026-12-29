import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import Avatar from '../common/Avatar';
import { useI18n } from '../../i18n';
import { playerName } from '../../utils/playerName';
import { colors, fonts } from '../../theme';

export const SEAT_COLORS = { ASKER: colors.teal, GIVER: colors.pink };

export default function OpponentSeat({ player, seat, muted, acting, role, size, dense, onManage }) {
  const { t, lang, textStyle } = useI18n();
  const name = playerName(player, t, lang);
  const seatLabel = player?.isBot ? t('bots.seatA11y', { name }) : name;
  const label = role ? t('seat.a11yRole', { name: seatLabel, role: t(`role.${role}`) })
    : muted ? t('seat.a11yMuted', { name: seatLabel }) : seatLabel;
  const color = SEAT_COLORS[role];
  const connected = player?.connected !== false;
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = acting ? withRepeat(withTiming(1, { duration: 650 }), -1, true) : 0;
    return () => cancelAnimation(pulse);
  }, [acting, pulse]);

  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.65 + pulse.value * 0.35 }));
  const AvatarFrame = onManage ? Pressable : View;

  return (
    <View style={[styles.wrap, muted && styles.muted]} accessibilityLabel={label}>
      <AvatarFrame style={[styles.avatar, { width: size + 6, height: size + 6 }]}
        {...(onManage && { onPress: onManage, hitSlop: 6, accessibilityRole: 'button', accessibilityLabel: t('waiting.managePlayers', { name }) })}>
        {!!role && (
          <Animated.View
            testID={acting ? 'acting-seat-ring' : 'participating-seat-ring'}
            style={[styles.ring, { borderRadius: (size + 6) / 2, borderColor: color }, ringStyle]}
          />
        )}
        <Avatar avatarId={player?.avatarId ?? 0} size={size} ring={color ?? colors.night} style={!connected && styles.offline} />
        {onManage && <View style={styles.manage} pointerEvents="none"><Ionicons name="ellipsis-horizontal" size={10} color={colors.night} /></View>}
        {player?.isBot && <Text style={styles.bot} aria-hidden>🤖</Text>}
        {(!connected || muted) && (
          <View style={styles.status}>
            <Ionicons name={connected ? 'volume-mute' : 'cloud-offline'} size={9} color={colors.white} />
          </View>
        )}
      </AvatarFrame>

      <Text testID="seat-name" style={[styles.name, dense && styles.denseName, textStyle]} numberOfLines={1} ellipsizeMode="tail">
        {name}
      </Text>
      <View testID="seat-counts" style={[styles.counts, dense && styles.denseCounts]}>
        <View style={styles.count}>
          <Ionicons name="albums-outline" size={dense ? 9 : 12} color={colors.night} />
          <Text style={[styles.number, dense && styles.denseNumber]}>{seat.cardCount}</Text>
        </View>
        <View style={styles.count}>
          <Ionicons name="eye" size={dense ? 9 : 12} color={colors.darkOrange} />
          <Text style={[styles.number, dense && styles.denseNumber]}>{seat.tokens}</Text>
        </View>
      </View>
      {!!role && (
        <View testID={`seat-role-${role}`} style={[styles.role, { backgroundColor: color }, dense && styles.denseRole]}>
          <Text style={[styles.roleText, dense && styles.denseRoleText, textStyle]} numberOfLines={1}>{t(`role.${role}`)}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', minWidth: 0, gap: 2 },
  muted: { opacity: 0.64 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  ring: { ...StyleSheet.absoluteFillObject, borderWidth: 2 },
  bot: { position: 'absolute', left: 0, top: 0, fontSize: 10, lineHeight: 12 },
  manage: { position: 'absolute', right: 0, top: 0, borderRadius: 7, paddingHorizontal: 2, backgroundColor: colors.cream },
  status: { position: 'absolute', right: 0, bottom: 0, backgroundColor: colors.night, borderRadius: 8, padding: 1 },
  offline: { opacity: 0.45 },
  name: { maxWidth: '100%', fontFamily: fonts.bold, fontSize: 13, lineHeight: 15, color: colors.white, textAlign: 'center' },
  denseName: { fontSize: 10, lineHeight: 12 },
  counts: { flexDirection: 'row', gap: 4, paddingHorizontal: 4, borderRadius: 10, backgroundColor: colors.cream },
  denseCounts: { gap: 2, paddingHorizontal: 2 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  number: { fontFamily: fonts.bold, fontSize: 11, lineHeight: 15, color: colors.night },
  denseNumber: { fontSize: 9, lineHeight: 12 },
  role: { maxWidth: '100%', borderRadius: 6, paddingHorizontal: 4, borderWidth: 1, borderColor: colors.night },
  denseRole: { paddingHorizontal: 2 },
  roleText: { fontFamily: fonts.bold, fontSize: 10, lineHeight: 13, color: colors.night, textAlign: 'center' },
  denseRoleText: { fontSize: 9, lineHeight: 12 },
});
