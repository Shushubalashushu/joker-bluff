import React from 'react';
import { Text } from 'react-native';
import { useI18n } from '../../i18n';
import { rich } from '../../i18n/rich';
import { noTranslateProps } from '../../utils/webTranslation';
import RequestedRanks, { rankArticle } from './RequestedRanks';

export default function OfferDeclaration({ declaration, number, style }) {
  const { t, textStyle } = useI18n();
  if (!declaration) return null;
  const { requestedRanks, substituteRank } = declaration;
  const rankText = (rank) => rank === 'JOKER' ? t('hand.joker') : <Text {...noTranslateProps}>{rank}</Text>;
  return (
    <Text style={[style, textStyle]}>
      {number != null && `${t('table.offerN', { n: number })} · `}
      {rich(t(substituteRank ? 'declaration.substitute' : 'declaration.standard', { article: rankArticle(requestedRanks[0]) }), {
        requested: <RequestedRanks ranks={requestedRanks} />,
        substitute: substituteRank && rankText(substituteRank),
      })}
    </Text>
  );
}
