import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useI18n } from '../../i18n';
import { colors, fonts } from '../../theme';
import { copyInviteLink, roomJoinUrl } from '../../utils/roomInvite';
import { noTranslateProps } from '../../utils/webTranslation';

export default function RoomInvite({ code }) {
  const { t, textStyle, isRTL } = useI18n();
  const [feedback, setFeedback] = useState(null);
  const timer = useRef(null);
  const copyAttempt = useRef(0);
  const link = roomJoinUrl(code);
  // Keep the URL on a separate line outside the localized code's bidi markers.
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${t('waiting.shareMessage', { code })}\n${link}`)}`;

  useEffect(() => () => {
    copyAttempt.current++;
    clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    const attempt = ++copyAttempt.current;
    clearTimeout(timer.current);
    let copied = false;
    try {
      copied = await copyInviteLink(link);
    } catch {
      // Keep the link visible for manual copy when clipboard access fails.
    }
    if (attempt !== copyAttempt.current) return;
    setFeedback(copied ? 'copied' : 'copyFailed');
    if (copied) timer.current = setTimeout(() => setFeedback(null), 2000);
  };

  const openWhatsApp = () => Linking.openURL(whatsapp).catch(() => setFeedback('whatsappFailed'));
  const whatsappProps = Platform.OS === 'web'
    ? { href: whatsapp, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } }
    : { onPress: openWhatsApp };
  const copyLabel = t(feedback === 'copied' ? 'waiting.copied' : 'waiting.copyLink');

  return (
    <View style={styles.invites}>
      <View style={[styles.row, isRTL && styles.rtl]}>
        <Pressable {...whatsappProps} accessibilityRole="link" accessibilityLabel={t('waiting.whatsapp')} style={({ pressed }) => [styles.button, styles.whatsapp, pressed && styles.pressed]}>
          <Ionicons name="logo-whatsapp" size={17} color={colors.white} />
          <Text style={[styles.label, textStyle]} adjustsFontSizeToFit minimumFontScale={0.85} numberOfLines={2}>{t('waiting.whatsapp')}</Text>
        </Pressable>
        <Pressable onPress={copy} accessibilityRole="button" accessibilityLabel={copyLabel} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
          {feedback !== 'copied' && <Ionicons name="link" size={17} color={colors.white} />}
          <Text accessibilityLiveRegion="polite" aria-live="polite" style={[styles.label, textStyle]} numberOfLines={2}>
            {copyLabel}
          </Text>
        </Pressable>
      </View>
      {feedback === 'copyFailed' && (
        <>
          <Text style={[styles.message, textStyle]} accessibilityRole="alert">{t('waiting.copyFailed')}</Text>
          <Text {...noTranslateProps} selectable style={styles.message}>{link}</Text>
        </>
      )}
      {feedback === 'whatsappFailed' && <Text style={[styles.message, textStyle]} accessibilityRole="alert">{t('waiting.whatsappFailed')}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  invites: { width: '100%', maxWidth: 400, gap: 6, minWidth: 0 },
  row: { flexDirection: 'row', gap: 8 },
  rtl: { flexDirection: 'row-reverse' },
  button: {
    flex: 1, minWidth: 0, minHeight: 46, paddingHorizontal: 6, paddingVertical: 4,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    borderRadius: 16, borderWidth: 3, borderColor: colors.night,
    borderBottomWidth: 5, backgroundColor: colors.darkBlue,
  },
  whatsapp: { backgroundColor: '#147A41' },
  pressed: { opacity: 0.78 },
  label: { flexShrink: 1, minWidth: 0, textAlign: 'center', fontFamily: fonts.bold, fontSize: 15, color: colors.white },
  message: { textAlign: 'center', fontFamily: fonts.semibold, fontSize: 13, color: colors.night },
});
