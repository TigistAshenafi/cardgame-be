import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, getRandomMatchId } from '../lib/websocket-client.js';

// Test configuration for 250 concurrent users
export const options = {
  stages: [
    { duration: '2m', target: 100 },  // Ramp up to 100 users
    { duration: '3m', target: 250 },  // Ramp up to 250 users
    { duration: '10m', target: 250 }, // Stay at 250 users
    { duration: '2m', target: 0 },    // Ramp down
  ],
  thresholds: {
    'ws_connections': ['count>0'],
    'ws_connections_failed': ['count<50'],
    'ws_messages_received': ['count>500'],
    'match_join_time': ['p(95)<1500'],
    'card_selection_time': ['p(95)<800'],
    'game_completions': ['count>100'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const WEBSOCKET_URL = __ENV.WEBSOCKET_URL || 'ws://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);
  const matchId = getRandomMatchId(50);

  console.log(`[VU ${__VU}] Starting game session as ${username}`);

  const client = new GameClient(WEBSOCKET_URL, userId, username);
  const response = client.connect();

  if (response && response.status === 101) {
    sleep(1);

    // Join match
    client.joinMatch(matchId);
    sleep(2);

    // Play full game
    client.playFullGame(2, 4);

    // Leave match
    client.leaveMatch();
    sleep(1);

    client.close();
  }

  // Variable think time
  sleep(Math.random() * 4 + 2);
}
