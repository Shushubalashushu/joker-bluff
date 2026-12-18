import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

export default function useVisibleWindow() {
  const windowSize = useWindowDimensions();
  const browser = Platform.OS === 'web' && typeof window !== 'undefined' ? window.visualViewport : null;
  const readHeight = () => browser?.scale === 1 ? Math.floor(browser.height) : null;
  const [visibleHeight, setVisibleHeight] = useState(readHeight);

  useEffect(() => {
    if (!browser) return undefined;
    // Safari's address bar can move independently of the layout viewport.
    const update = () => setVisibleHeight(browser.scale === 1 ? Math.floor(browser.height) : null);
    update();
    browser.addEventListener('resize', update);
    return () => browser.removeEventListener('resize', update);
  }, [browser]);

  const height = windowSize.width < 760 && visibleHeight > 0 ? Math.min(windowSize.height, visibleHeight) : windowSize.height;
  return { ...windowSize, height };
}
