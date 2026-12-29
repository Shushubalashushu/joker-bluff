import React, { useState } from 'react';
import { Keyboard, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import CartoonButton from '../common/CartoonButton';
import Avatar from '../common/Avatar';
import { NICKNAME_MAX } from '../../config';
import useKeyboardLift from '../../hooks/useKeyboardLift';
import { useI18n } from '../../i18n';
import { colors, fonts, gradients, cartoonShadow } from '../../theme';
import { viewport } from '../../theme/layout';
import { playerName } from '../../utils/playerName';

export default function LobbyActionModal({ action, kickCount = 0, online, onClose, onSubmit, onBan }) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(null);
  const cancel = () => {
    if (busy) return;
    Keyboard.dismiss();
    onClose();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel} statusBarTranslucent
      accessibilityLabel={action.kind === 'kickInGame' ? t('moderation.confirm', { name: playerName(action.player, t, lang) }) : undefined}>
      <SafeAreaProvider style={viewport}>
        <ActionSheet action={action} kickCount={kickCount} online={online} busy={busy} setBusy={setBusy} onCancel={cancel} onClose={onClose} onSubmit={onSubmit} onBan={onBan} />
      </SafeAreaProvider>
    </Modal>
  );
}

function ActionSheet({ action, kickCount, online, busy, setBusy, onCancel, onClose, onSubmit, onBan }) {
  const { t, tError, lang, textStyle, alignStart } = useI18n();
  const editing = action.kind === 'rename';
  const inGame = action.kind === 'kickInGame';
  const moderating = inGame || action.kind === 'moderate';
  const escalates = kickCount > 0;
  const lobbyModeration = moderating && !inGame;
  const kickLabel = t(escalates ? 'moderation.kickAndBan' : 'waiting.kick');
  const primaryLabel = inGame ? kickLabel : t(editing ? 'common.save' : lobbyModeration ? 'waiting.ban' : 'bots.remove');
  const name = playerName(action.player, t, lang);
  const [nickname, setNickname] = useState(action.player.nickname);
  const [error, setError] = useState(null);
  const { targetRef, liftStyle } = useKeyboardLift({ margin: 100, enabled: editing });
  const cleanName = nickname.trim();
  const canSubmit = online && (!editing || (!!cleanName && cleanName !== action.player.nickname));

  const run = async (kind, send) => {
    if (busy || !canSubmit) return;
    Keyboard.dismiss();
    setBusy(kind);
    setError(null);
    const result = await send(editing ? cleanName : action.player.id);
    setBusy(null);
    if (result.ok) onClose();
    else setError(result);
  };
  const submit = () => run('submit', onSubmit);

  return (
    <SafeAreaView style={styles.backdrop}>
      <Animated.View style={[styles.sheet, liftStyle]} accessibilityViewIsModal>
        <Text style={[styles.title, textStyle]} accessibilityRole="header">
          {t(editing ? 'waiting.editNickname' : inGame ? 'moderation.confirm' : moderating ? 'waiting.managePlayers' : 'bots.remove', { name })}
        </Text>
        {editing ? (
          <TextInput
            ref={targetRef}
            value={nickname}
            onChangeText={(value) => {
              setNickname(value);
              setError(null);
            }}
            maxLength={NICKNAME_MAX}
            editable={!busy}
            autoFocus
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={submit}
            accessibilityLabel={t('profile.nickname')}
            style={[styles.input, alignStart]}
          />
        ) : moderating ? (
          <>
            <Avatar avatarId={action.player.avatarId} size={48} style={styles.avatar} />
            <Text style={[styles.body, escalates && styles.error, textStyle]}>{t(escalates ? 'moderation.secondKick' : 'moderation.firstKick')}</Text>
            {inGame && <Text style={[styles.body, textStyle]}>{t('moderation.takeover')}</Text>}
          </>
        ) : (
          <Text style={[styles.body, textStyle]}>
            {t('bots.removeConfirm', { name })}
          </Text>
        )}
        {!!error && <Text style={[styles.error, textStyle]} accessibilityRole="alert">{tError(error)}</Text>}
        <View style={styles.buttons}>
          <CartoonButton
            title={lobbyModeration ? kickLabel : t('common.cancel')}
            size="sm"
            gradient={gradients.blue}
            lipColor={colors.darkBlue}
            style={styles.button}
            disabled={!!busy || (lobbyModeration && !canSubmit)}
            loading={lobbyModeration && busy === 'submit'}
            onPress={lobbyModeration ? submit : onCancel}
          />
          <CartoonButton
            title={primaryLabel}
            size="sm"
            gradient={editing ? gradients.success : gradients.danger}
            lipColor={editing ? colors.darkGreen : colors.darkRed}
            style={styles.button}
            disabled={!!busy || !canSubmit}
            loading={busy === (lobbyModeration ? 'ban' : 'submit')}
            onPress={lobbyModeration ? () => run('ban', onBan) : submit}
          />
        </View>
        {lobbyModeration && (
          <CartoonButton title={t('common.cancel')} size="sm" disabled={!!busy} onPress={onCancel} />
        )}
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...viewport, backgroundColor: colors.overlay, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  sheet: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.cream,
    borderRadius: 28,
    borderWidth: 4,
    borderColor: colors.night,
    padding: 16,
    gap: 12,
    ...cartoonShadow,
  },
  title: { fontFamily: fonts.bold, fontSize: 24, color: colors.purple, textAlign: 'center' },
  avatar: { alignSelf: 'center' },
  body: { fontFamily: fonts.semibold, fontSize: 16, color: colors.night, textAlign: 'center' },
  input: {
    minHeight: 46,
    borderWidth: 2,
    borderColor: colors.night,
    borderRadius: 14,
    backgroundColor: colors.white,
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 18,
    color: colors.night,
  },
  error: { fontFamily: fonts.semibold, color: colors.red, textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});
