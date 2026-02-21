import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, generateDeviceFingerprint, login } from '../lib/websocket-client.js';

// Test configuration for 100 concurrent users
export const options = {
  stages: [
    { duration: '1m', target: 50 },   // Ramp up to 50 users
    { duration: '3m', target: 100 },  // Ramp up to 100 users
    { duration: '5m', target: 100 },  // Stay at 100 users
    { duration: '1m', target: 0 },    // Ramp down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<2000'],
    'match_creations': ['count>10'],
    'success_rate': ['rate>0.90'],
    'api_errors': ['count<50'],
    'login_failures': ['count<10'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const TEST_PHONE_PREFIX = __ENV.TEST_PHONE_PREFIX || '+251911';
const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'TestPassword123!';

export default function () {
  const userId = generateUserId(__VU, __ITER);
  const username = generateUsername(__VU);
  
  // Generate phone number: +251911000001, +251911000002, etc.
  const phoneNumber = `${TEST_PHONE_PREFIX}${String(__VU).padStart(6, '0')}`;
  
  // Generate unique device fingerprint for this user
  const deviceFingerprint = generateDeviceFingerprint(username);

  console.log(`[VU ${__VU}] Starting game session as ${username} (${phoneNumber})`);

  // Login to get authentication token using phone number and device fingerprint
  const token = login(BACKEND_URL, phoneNumber, TEST_PASSWORD, deviceFingerprint);
  
  if (!token) {
    console.error(`[VU ${__VU}] Failed to login, skipping iteration`);
    sleep(5);
    return;
  }

  const client = new GameClient(BACKEND_URL, userId, username, token);

  // Scenario 1: Check available matches
  const availableMatches = client.getAvailableMatches();
  sleep(1);

  // Scenario 2: Create or join a match
  let match;
  if (availableMatches && availableMatches.length > 0 && Math.random() > 0.5) {
    // Join existing match (50% chance)
    const randomMatch = availableMatches[Math.floor(Math.random() * availableMatches.length)];
    console.log(`[VU ${__VU}] Joining existing match ${randomMatch.id}`);
    match = client.joinMatch(randomMatch.id);
  } else {
    // Create new match (50% chance)
    console.log(`[VU ${__VU}] Creating new match`);
    match = client.createMatch(10);
  }

  if (match) {
    sleep(2);

    // Simulate playing the game
    console.log(`[VU ${__VU}] Playing game in match ${match.id}`);
    client.playFullGame(2, 5);

    // Check match status
    client.getMatch(match.id);
    sleep(1);
  }

  // Check balance
  client.getBalance();

  // Think time before next iteration
  sleep(Math.random() * 5 + 3);
}
