const ZONE_PALETTE = ['#17645f', '#e58c45', '#6b5bb8', '#c95c76', '#5a8c3a', '#3578b8'];

export function colorForZone(zoneCode) {
  const code = String(zoneCode || '');
  const index = [...code].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return ZONE_PALETTE[index % ZONE_PALETTE.length];
}

export const SENSOR_TYPE_LEGEND = [
  { key: 'AIR_QUALITY', label: 'Air Quality (PM2.5 / PM10)', color: '#e85d3f' },
  { key: 'WEATHER', label: 'Weather & Wind', color: '#2b8cbe' },
  { key: 'WATER_SOIL', label: 'Water, Flow & Soil', color: '#17645f' },
  { key: 'GAS', label: 'Gas & Emissions', color: '#d99b26' },
  { key: 'EQUIPMENT', label: 'Equipment, Vibration & Activity', color: '#7b61b8' },
  { key: 'MULTI', label: 'Multi-Sensor / General', color: '#2fa66c' },
];

export function colorForSensorType(deviceType = '', metadata = {}) {
  const text = `${deviceType} ${(metadata?.metrics || []).join(' ')}`.toUpperCase();
  if (text.includes('MULTI')) return '#2fa66c';
  if (text.includes('PM') || text.includes('DUST') || text.includes('AIR')) return '#e85d3f';
  if (text.includes('WIND') || text.includes('WEATHER') || text.includes('RAIN') || text.includes('TEMP') || text.includes('HUMID')) return '#2b8cbe';
  if (text.includes('WATER') || text.includes('TANK') || text.includes('FLOW') || text.includes('SOIL')) return '#17645f';
  if (text.includes('GAS')) return '#d99b26';
  if (text.includes('VIBR') || text.includes('EQUIP') || text.includes('VEHIC') || text.includes('WORK')) return '#7b61b8';
  return '#2fa66c';
}
