import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useAssets } from 'expo-asset';
import * as ScreenOrientation from 'expo-screen-orientation';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useFonts, Fredoka_500Medium, Fredoka_600SemiBold, Fredoka_700Bold } from '@expo-google-fonts/fredoka';

import { LanguageProvider } from './src/i18n'; // also disables RN's automatic RTL layout mirroring
import { ProfileProvider } from './src/context/ProfileContext';
import { AudioProvider } from './src/context/AudioContext';
import { GameProvider, useGame } from './src/context/GameContext';
import LobbyScreen from './src/screens/LobbyScreen';
import WaitingRoomScreen from './src/screens/WaitingRoomScreen';
import GameScreen from './src/screens/GameScreen';
import AudioToggle from './src/components/AudioToggle';
import ConnectionBanner from './src/components/ConnectionBanner';
import PrivateGameModal from './src/components/lobby/PrivateGameModal';
import { CARD_ARTWORK_ASSETS } from './src/components/game/cardArtwork';
import { colors } from './src/theme';
import { viewport } from './src/theme/layout';
import { clearRoomInvite, readRoomInvite } from './src/utils/roomInvite';

/**
 * Navigation is driven by SERVER state, not by taps:
 *   no room            -> Lobby
 *   room "waiting"     -> Waiting room
 *   room playing/over  -> Game board
 * This makes reconnects trivial: the server pushes room_state and the app
 * lands on the right screen automatically.
 */
function Router() {
  const { room, connection, joinRoom } = useGame();
  const [inviteCode, setInviteCode] = useState(readRoomInvite);
  const screen = !room ? 'lobby' : room.status === 'waiting' ? 'waiting' : 'game';
  const joinedInvite = inviteCode && room?.code === inviteCode;

  useEffect(() => {
    if (joinedInvite) {
      clearRoomInvite();
      setInviteCode(null);
    }
  }, [joinedInvite]);

  return (
    <>
      <Animated.View key={screen} entering={FadeIn.duration(250)} exiting={FadeOut.duration(150)} style={styles.fill}>
        {screen === 'lobby' && <LobbyScreen />}
        {screen === 'waiting' && <WaitingRoomScreen key={room.lifecycleId} />}
        {screen === 'game' && <GameScreen />}
      </Animated.View>
      {inviteCode && !joinedInvite && (
        <PrivateGameModal
          visible
          initialCode={inviteCode}
          canConnect={connection === 'online'}
          onJoin={joinRoom}
          onClose={() => {
            clearRoomInvite();
            setInviteCode(null);
          }}
        />
      )}
    </>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ Fredoka_500Medium, Fredoka_600SemiBold, Fredoka_700Bold });
  const [cardArtwork, artworkError] = useAssets(CARD_ARTWORK_ASSETS);
  useEffect(() => {
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    }
  }, []);

  if ((!fontsLoaded && !fontError) || (!cardArtwork && !artworkError)) {
    return (
      <View style={[styles.fill, styles.splash]}>
        <ActivityIndicator color={colors.yellow} size="large" />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={[styles.fill, styles.layout]}>
      <SafeAreaProvider style={viewport}>
        <LanguageProvider>
          <ProfileProvider>
            <AudioProvider>
              <GameProvider>
                <StatusBar style="light" />
                <Router />
                {/* Persistent overlays, visible on every screen */}
                <ConnectionBanner />
                <AudioToggle />
              </GameProvider>
            </AudioProvider>
          </ProfileProvider>
        </LanguageProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: viewport,
  layout: { direction: 'ltr' },
  splash: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.purple },
});
