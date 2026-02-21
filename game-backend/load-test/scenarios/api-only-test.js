import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername } from '../lib/websocket-client.js';

// API-only load test (no WebSocket)
// Tests REST endpoints for matchmaking and game management
export const options = {
  stages: [
    { duration: '2m', target: 100 },
    { duration: '5m', target: 250 },
    { duration: '10m', target: 500 },
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    'http_req_duration': ['p(95)<2000', 'p(99)<3000'],
    'http_req_failed': ['rate<0.05'],
    'match_creations': ['count>50'],
    'match_joins': ['count>50'],
    'success_rate': ['rate>0.95'],
    'api_errors': ['count<100'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);

  const client = new GameClient(BACKEND_URL, userId, username);

  // 1. Get available matches
  const matches = client.getAvailableMatches();
  sleep(0.5);

  // 2. Create or join match
  let match;
  if (matches && matches.length > 0 && Math.random() > 0.3) {
    // 70% join existing
    const targetMatch = matches[Math.floor(Math.random() * matches.length)];
    match = client.joinMatch(targetMatch.id);
  } else {
    // 30% create new
    match = client.createMatch(Math.floor(Math.random() * 50) + 10);
  }

  if (match) {
    sleep(1);
    
    // 3. Simulate gameplay
    client.playFullGame(1, 3);
    
    // 4. Check match status
    client.getMatch(match.id);
    sleep(0.5);
  }

  // 5. Check balance
  client.getBalance();

  sleep(Math.random() * 3 + 1);
}
