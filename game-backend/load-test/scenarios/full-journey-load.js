import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { GameClient, generateDeviceFingerprint, register, login } from '../lib/websocket-client.js';

// Custom metrics
export const registrationAttempts = new Counter('registration_attempts');
export const registrationFailures = new Counter('registration_failures');
export const registrationSuccesses = new Counter('registration_successes');
export const fullJourneyCompletions = new Counter('full_journey_completions');

// Test configuration for full user journey
export const options = {
  stages: [
    { duration: '30s', target: 5 },   // Ramp up to 5 users
    { duration: '1m', target: 10 },   // Ramp up to 10 users
    { duration: '2m', target: 10 },   // Stay at 10 users
    { duration: '30s', target: 0 },   // Ramp down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<5000'],
    'registration_failures': ['count<3'],
    'login_failures': ['count<3'],
    'full_journey_completions': ['count>5'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const TEST_PHONE_PREFIX = __ENV.TEST_PHONE_PREFIX || '+251913'; // Different prefix
const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'TestPassword123!';

export default function () {
  // Generate unique user details for this iteration
  const timestamp = Date.now();
  const vuId = __VU;
  const iterId = __ITER;
  
  // Create unique username and phone number
  const username = `journey_user_${vuId}_${iterId}_${timestamp}`;
  const phoneNumber = `${TEST_PHONE_PREFIX}${String(vuId).padStart(3, '0')}${String(iterId).padStart(3, '0')}`;
  const userId = `user_${vuId}_${iterId}`;
  
  // Generate unique device fingerprint
  const deviceFingerprint = generateDeviceFingerprint(username);

  console.log(`[VU ${vuId}] Starting full journey for: ${username} (${phoneNumber})`);

  // ===== STEP 1: REGISTRATION =====
  console.log(`[VU ${vuId}] Step 1: Registering user ${username}`);
  registrationAttempts.add(1);
  
  const registerToken = register(BACKEND_URL, username, phoneNumber, TEST_PASSWORD, deviceFingerprint);
  
  if (!registerToken) {
    console.error(`[VU ${vuId}] Registration failed, aborting journey`);
    registrationFailures.add(1);
    sleep(5);
    return;
  }

  registrationSuccesses.add(1);
  console.log(`[VU ${vuId}] ✓ Registration successful`);
  sleep(1);

  // ===== STEP 2: LOGIN =====
  console.log(`[VU ${vuId}] Step 2: Logging in as ${username}`);
  
  const loginToken = login(BACKEND_URL, phoneNumber, TEST_PASSWORD, deviceFingerprint);
  
  if (!loginToken) {
    console.error(`[VU ${vuId}] Login failed, aborting journey`);
    sleep(5);
    return;
  }

  console.log(`[VU ${vuId}] ✓ Login successful`);
  sleep(1);

  // ===== STEP 3: GAME INTERACTIONS =====
  console.log(`[VU ${vuId}] Step 3: Interacting with game`);
  
  const client = new GameClient(BACKEND_URL, userId, username, loginToken);

  // Check available matches
  const availableMatches = client.getAvailableMatches();
  console.log(`[VU ${vuId}] ✓ Retrieved available matches`);
  sleep(1);

  // Create or join a match
  let match;
  if (availableMatches && availableMatches.length > 0 && Math.random() > 0.7) {
    // Join existing match (30% chance)
    const randomMatch = availableMatches[Math.floor(Math.random() * availableMatches.length)];
    console.log(`[VU ${vuId}] Joining existing match ${randomMatch.id}`);
    match = client.joinMatch(randomMatch.id);
  } else {
    // Create new match (70% chance)
    console.log(`[VU ${vuId}] Creating new match`);
    match = client.createMatch(10);
  }

  if (match) {
    console.log(`[VU ${vuId}] ✓ Match interaction successful`);
    sleep(1);

    // Simulate playing a quick game
    console.log(`[VU ${vuId}] Playing game in match ${match.id}`);
    client.playFullGame(1, 3); // Shorter game for load testing
    console.log(`[VU ${vuId}] ✓ Game completed`);
    sleep(1);
  }

  // Check balance
  client.getBalance();
  console.log(`[VU ${vuId}] ✓ Balance checked`);

  // Journey completed successfully
  fullJourneyCompletions.add(1);
  console.log(`[VU ${vuId}] ✅ Full journey completed successfully`);

  // Think time before next iteration
  sleep(Math.random() * 3 + 2);
}
