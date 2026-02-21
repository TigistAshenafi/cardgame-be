import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, getRandomMatchId } from '../lib/websocket-client.js';

// Spike test - sudden traffic increases
export const options = {
  stages: [
    { duration: '1m', target: 50 },    // Normal load
    { duration: '30s', target: 500 },  // Spike!
    { duration: '2m', target: 500 },   // Sustain spike
    { duration: '30s', target: 50 },   // Drop back
    { duration: '2m', target: 50 },    // Normal load
    { duration: '30s', target: 600 },  // Bigger spike!
    { duration: '2m', target: 600 },   // Sustain
    { duration: '1m', target: 0 },     // Ramp down
  ],
  thresholds: {
    'ws_connections': ['count>0'],
    'ws_connections_failed': ['rate<0.15'], // Allow 15% failure during spikes
    'match_join_time': ['p(95)<5000'],
    'card_selection_time': ['p(95)<2000'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const WEBSOCKET_URL = __ENV.WEBSOCKET_URL || 'ws://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);
  const matchId = getRandomMatchId(100);

  const client = new GameClient(WEBSOCKET_URL, userId, username);
  const response = client.connect();

  if (response && response.status === 101) {
    sleep(0.5);

    client.joinMatch(matchId);
    sleep(1);

    client.playFullGame(1, 3);

    client.leaveMatch();
    sleep(0.5);

    client.close();
  }

  sleep(Math.random() * 2 + 1);
}
