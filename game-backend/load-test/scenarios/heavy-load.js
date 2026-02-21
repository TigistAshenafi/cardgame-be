import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, getRandomMatchId } from '../lib/websocket-client.js';

// Test configuration for 500 concurrent users
export const options = {
  stages: [
    { duration: '3m', target: 200 },  // Ramp up to 200 users
    { duration: '5m', target: 400 },  // Ramp up to 400 users
    { duration: '7m', target: 500 },  // Ramp up to 500 users
    { duration: '15m', target: 500 }, // Stay at 500 users
    { duration: '3m', target: 0 },    // Ramp down
  ],
  thresholds: {
    'ws_connections': ['count>0'],
    'ws_connections_failed': ['count<100'],
    'ws_messages_received': ['count>1000'],
    'match_join_time': ['p(95)<2000'],
    'card_selection_time': ['p(95)<1000'],
    'game_completions': ['count>200'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const WEBSOCKET_URL = __ENV.WEBSOCKET_URL || 'ws://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);
  const matchId = getRandomMatchId(100);

  console.log(`[VU ${__VU}] Starting game session as ${username}`);

  const client = new GameClient(WEBSOCKET_URL, userId, username);
  const response = client.connect();

  if (response && response.status === 101) {
    sleep(0.5);

    // Join match
    client.joinMatch(matchId);
    sleep(1.5);

    // Play full game with shorter think times
    client.playFullGame(1, 3);

    // Leave match
    client.leaveMatch();
    sleep(0.5);

    client.close();
  }

  // Shorter think time for heavy load
  sleep(Math.random() * 3 + 1);
}
