import React from 'react';
import { Text } from 'react-native';
import { useI18n } from '../../i18n';
import { noTranslateProps } from '../../utils/webTranslation';

export function rankArticle(rank) {
  return rank === 'A' || rank === '8' ? 'an' : 'a';
}

export default function RequestedRanks({ ranks, style }) {
  const { t, isRTL } = useI18n();
  return ranks.map((rank, index) => (
    <React.Fragment key={rank}>
      {index > 0 && t('rank.or')}
      {isRTL && '\u2066'}
      <Text {...noTranslateProps} style={style}>{rank}</Text>
      {isRTL && '\u2069'}
    </React.Fragment>
  ));
}
