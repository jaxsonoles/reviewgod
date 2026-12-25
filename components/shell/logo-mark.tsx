import Svg, { Rect } from 'react-native-svg';

/** The product mark: a tiny status strip where one day had an incident. Same drawing as the app icon. */
const BARS = [
  { x: 14, fill: '#2f9e5e' },
  { x: 25, fill: '#2f9e5e' },
  { x: 36, fill: '#e5534b' },
  { x: 47, fill: '#2f9e5e' },
];

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <Rect x={0} y={0} width={64} height={64} rx={14} fill="#161a1f" />
      {BARS.map((b) => (
        <Rect key={b.x} x={b.x - 1.5} y={17} width={6} height={30} rx={2} fill={b.fill} />
      ))}
    </Svg>
  );
}
