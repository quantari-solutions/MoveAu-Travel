import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import type { Coordinate, Geometry } from '../src/model.ts';

interface Marker { point: Coordinate; label: string }

export function RouteOverlay({ lines, marks }: { lines: Geometry[]; marks: Marker[] }) {
  const points = [...lines.flat(), ...marks.map(marker => marker.point)];
  if (!points.length) return <Text>Route geometry appears after you plan a trip or find a mapped record.</Text>;
  const [xMin, yMin] = [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1]))];
  const [xMax, yMax] = [Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
  const latitudeScale = Math.cos((yMax + yMin) * Math.PI / 360);
  const scale = Math.min(280 / Math.max((xMax - xMin) * latitudeScale, 0.0006), 160 / Math.max(yMax - yMin, 0.0006));
  const project = ([x, y]: Coordinate): Coordinate => [160 + (x - (xMax + xMin) / 2) * scale * latitudeScale,
    100 - (y - (yMax + yMin) / 2) * scale];
  const colors = ['#007254', '#245b83', '#84541e'];
  return <View accessible accessibilityLabel={`Fixture route overlay. ${marks.map(item => item.label).join(', ')}`}>
    <Svg width="100%" height={200} viewBox="0 0 320 200" style={{ backgroundColor: '#e7f0e9', borderRadius: 12 }}>
      {lines.filter(line => line.length >= 2).map((line, i) => <Polyline key={i} points={line.map(point => project(point).join(',')).join(' ')}
        fill="none" stroke={colors[i % colors.length]} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />)}
      {marks.map((mark, i) => {
        const [x, y] = project(mark.point);
        return <Circle key={i} cx={x} cy={y} r={5} fill="#102a28" stroke="#fff" strokeWidth={2} />;
      })}
    </Svg>
    <Text>{marks.map(marker => marker.label).join(' · ')}</Text>
    <Text>Fixture geography. The web test surface offers an optional street basemap.</Text>
  </View>;
}
