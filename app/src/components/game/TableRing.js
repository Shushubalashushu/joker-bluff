import React from 'react';
import { StyleSheet, View } from 'react-native';
import OpponentSeat from './OpponentSeat';
import TableArea from './TableArea';
import { PHASES } from '../../constants/events';

export default function TableRing({ game, myId, playerOf, nameOf, viewportWidth, short, tight, choosing, cardSize, concealed }) {
  const ownIndex = game.seats.findIndex(({ id }) => id === myId);
  // Clockwise from six o'clock: the next server seat starts on the left.
  const seats = ownIndex < 0 ? game.seats : [...game.seats.slice(ownIndex + 1), ...game.seats.slice(0, ownIndex)];
  const finished = game.phase === PHASES.FINISHED;
  const count = seats.length;
  const wide = viewportWidth >= 760;
  const dense = viewportWidth < 500 && count > 4;
  const ringWidth = Math.min(viewportWidth - 12, count <= 3 ? 650 : 960);
  const seatWidth = Math.min(wide ? 104 : 74, Math.floor(ringWidth / Math.max(1, count)) - 3);
  const avatar = dense ? 27 : wide ? short ? 32 : 44 : 34;
  // Include the outer ring, name, counters, role badge and gaps.
  const seatHeight = avatar + (dense ? 50 : 57);
  const depth = wide && !short ? 42 : dense ? 11 : 16;
  const flanks = wide && count >= 4;
  const positions = seats.map((seat, index) => {
    const across = count > 1 ? index / (count - 1) : 0.5;
    const fromCenter = (across * 2 - 1) * 0.93;
    const y = depth * (1 - Math.sqrt(1 - fromCenter * fromCenter)) / (1 - Math.sqrt(1 - 0.93 ** 2));
    return { seat, left: across * (ringWidth - seatWidth), top: Math.round(y) };
  });
  // The outer two seats can extend down beside the felt. All seats above it
  // keep their complete badge clearance, whatever their current role.
  const aboveFelt = flanks ? positions.slice(1, -1) : positions;
  const tableTop = seatHeight + Math.max(0, ...aboveFelt.map(({ top }) => top)) + 3;
  const feltWidth = flanks ? ringWidth - 2 * (seatWidth + 8) : ringWidth;

  return (
    <View style={[styles.ring, { width: ringWidth }]}>
      <View testID="opponent-arc" pointerEvents="box-none" style={[styles.seats, { height: tableTop }]}>
        {positions.map(({ seat, left, top }) => {
          const role = finished ? null : seat.isHolder ? 'GIVER' : seat.isActive ? 'ASKER' : null;
          return (
            <View key={seat.id} testID={`opponent-seat-${seat.id}`} style={[styles.seat, { left, top, width: seatWidth }]}>
              <OpponentSeat
                player={playerOf(seat.id)}
                seat={seat}
                muted={!finished && !role}
                acting={!finished && seat.id === game.actorId}
                role={role}
                size={avatar}
                dense={dense}
              />
            </View>
          );
        })}
      </View>
      <View style={{ width: feltWidth }} testID="game-table">
        <TableArea game={game} myId={myId} nameOf={nameOf} width={feltWidth} concealed={concealed} compact={tight || choosing || !wide} cardSize={cardSize} wide={wide} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { alignItems: 'center', direction: 'ltr' },
  seats: { alignSelf: 'stretch', zIndex: 1 },
  seat: { position: 'absolute' },
});
