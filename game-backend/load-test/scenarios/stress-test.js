import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, getRandomMatchId } from '../lib/websocket-client.js';

// Stress test - progressively increase load to find breaking point
export const options = {
  stages: [
    { duration: '2m', target: 100 },   // Start at 100
    { duration: '3m', target: 200 },   // Increase to 200
    { duration: '3m', target: 300 },   // Increase to 300
    { duration: '3m', target: 400 },   // Increase to 400
    { duration: '3m', target: 500 },   // Increase to 500
    { duration: '3m', target: 600 },   // Push to 600
    { duration: '3m', target: 700 },   // Push to 700
    { duration: '2m', target: 0 },     // Ramp down
  ],
  thresholds: {
    'ws_connections': ['count>0'],
    'ws_connections_failed': ['rate<0.1'], // Less than 10% failure rate
    'match_join_time': ['p(95)<3000'],
    'card_selection_time': ['p(95)<1500'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const WEBSOCKET_URL = __ENV.WEBSOCKET_URL || 'ws://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);
  const matchId = getRandomMatchId(150);

  const client = new GameClient(WEBSOCKET_URL, userId, username);
  const response = client.connect();

  if (response && response.status === 101) {
    sleep(0.5);

    client.joinMatch(matchId);
    sleep(1);

    // Quick gameplay
    client.playFullGame(0.5, 2);

    client.leaveMatch();
    sleep(0.5);

    client.close();
  }

  sleep(Math.random() * 2 + 0.5);
}
