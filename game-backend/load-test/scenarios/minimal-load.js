import { sleep } from 'k6';
import { GameClient, generateUserId, generateUsername, generateDeviceFingerprint, login } from '../lib/websocket-client.js';

// Minimal test configuration for 20 concurrent users
// Use this to test if the backend can handle a smaller load
export const options = {
  stages: [
    { duration: '30s', target: 10 },  // Ramp up to 10 users
    { duration: '1m', target: 20 },   // Ramp up to 20 users
    { duration: '2m', target: 20 },   // Stay at 20 users
    { duration: '30s', target: 0 },   // Ramp down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<5000'],  // More lenient threshold
    'success_rate': ['rate>0.90'],
    'api_errors': ['count<20'],
    'login_failures': ['count<5'],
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

  // Just test login, don't do full game flow
  console.log(`[VU ${__VU}] Login successful`);

  // Think time before next iteration
  sleep(Math.random() * 3 + 2);
}
