import { sleep, check } from 'k6';
import http from 'k6/http';
import { GameClient, generateUserId, generateUsername } from '../lib/websocket-client.js';

// Realistic gameplay scenario with API calls
export const options = {
  stages: [
    { duration: '2m', target: 100 },
    { duration: '5m', target: 200 },
    { duration: '10m', target: 300 },
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    'http_req_duration': ['p(95)<2000'],
    'ws_connections': ['count>0'],
    'game_completions': ['count>50'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const WEBSOCKET_URL = __ENV.WEBSOCKET_URL || 'ws://localhost:3001';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);

  // 1. Check available matches (HTTP)
  const matchesResponse = http.get(`${BACKEND_URL}/matchmaking/available`);
  check(matchesResponse, {
    'Get matches status 200': (r) => r.status === 200,
  });
  sleep(1);

  // 2. Create or join a match (HTTP)
  const createMatchResponse = http.post(
    `${BACKEND_URL}/matchmaking/create`,
    JSON.stringify({
      stakeAmount: 10,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  let matchId;
  if (createMatchResponse.status === 201) {
    const matchData = JSON.parse(createMatchResponse.body);
    matchId = matchData.id;
  } else {
    // If creation fails, use a random match ID
    matchId = `match-${Math.floor(Math.random() * 50) + 1}`;
  }

  sleep(1);

  // 3. Connect via WebSocket and play
  const client = new GameClient(WEBSOCKET_URL, userId, username);
  const wsResponse = client.connect();

  if (wsResponse && wsResponse.status === 101) {
    sleep(1);

    // Join the match
    client.joinMatch(matchId);
    sleep(2);

    // Play the game with realistic timing
    for (let round = 1; round <= 5; round++) {
      // Think time before selecting card
      sleep(Math.random() * 4 + 2);

      // Select card
      client.selectCard(round);

      // Wait for round to complete
      sleep(Math.random() * 3 + 2);
    }

    // Leave match
    client.leaveMatch();
    sleep(1);

    client.close();
  }

  // 4. Check user balance (HTTP)
  const balanceResponse = http.get(`${BACKEND_URL}/tokens/balance`);
  check(balanceResponse, {
    'Get balance status 200': (r) => r.status === 200,
  });

  // Think time before next session
  sleep(Math.random() * 10 + 5);
}
