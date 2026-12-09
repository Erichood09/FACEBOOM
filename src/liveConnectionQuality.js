export function getLiveConnectionQualityLabel(quality) {
  switch (quality) {
    case 'excellent':
      return 'Excellent connection';
    case 'good':
      return 'Good connection';
    case 'poor':
      return 'Weak connection';
    case 'lost':
      return 'Connection lost';
    default:
      return 'Checking connection';
  }
}
