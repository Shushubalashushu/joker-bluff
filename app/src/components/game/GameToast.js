import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { colors, fonts } from '../../theme';

// Status translations can start with a decorative emoji and a space.
const LEADING_ICON = /^([\u{1F000}-\u{1FAFF}\u2600-\u27BF]\uFE0F?) /u;

/** Shows each new message for a couple of seconds. Keyed by the event timestamp. */
export default function GameToast({ message, eventKey, compact = false }) {
  const { textStyle, isRTL } = useI18n();
  const [visible, setVisible] = useState(false);
  const prefix = message?.match(LEADING_ICON);
  const caption = prefix ? message.slice(prefix[0].length) : message;

  useEffect(() => {
    if (!message) return undefined;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 2200);
    return () => clearTimeout(t);
  }, [eventKey, message]);

  return (
    <View pointerEvents="none" style={[styles.slot, compact && styles.slotCompact]}>
      {visible && !!message && (
        <View testID="status-toast" style={[styles.toast, isRTL && styles.rtl]}>
          {prefix && <Text testID="status-toast-icon" style={styles.icon} aria-hidden>{prefix[1]}</Text>}
          <Text testID="status-toast-text" style={[styles.caption, textStyle]} numberOfLines={1} accessibilityLiveRegion="polite">
            {caption}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { minHeight: 24, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14 },
  slotCompact: { minHeight: 18 },
  toast: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: colors.night,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.yellow,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  rtl: { flexDirection: 'row-reverse' },
  icon: { fontSize: 13, lineHeight: 16, includeFontPadding: false },
  caption: {
    flexShrink: 1,
    minWidth: 0,
    fontFamily: fonts.bold,
    fontSize: 12,
    lineHeight: 16,
    includeFontPadding: false,
    color: colors.white,
    textAlign: 'center',
  },
});
