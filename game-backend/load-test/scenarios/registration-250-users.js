import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { generateDeviceFingerprint, register, login } from '../lib/websocket-client.js';

// Custom metrics
export const registrationAttempts = new Counter('registration_attempts');
export const registrationFailures = new Counter('registration_failures');
export const registrationSuccesses = new Counter('registration_successes');

// Test configuration for 250 concurrent users
export const options = {
  stages: [
    { duration: '1m', target: 50 },   // Ramp up to 50 users
    { duration: '1m', target: 100 },  // Ramp up to 100 users
    { duration: '1m', target: 150 },  // Ramp up to 150 users
    { duration: '1m', target: 200 },  // Ramp up to 200 users
    { duration: '1m', target: 250 },  // Ramp up to 250 users
    { duration: '3m', target: 250 },  // Stay at 250 users
    { duration: '1m', target: 0 },    // Ramp down
  ],
  thresholds: {
    'http_req_duration': ['p(95)<15000'], // 15s threshold for very high load
    'http_req_failed': ['rate<0.10'],     // Less than 10% failures
    'registration_failures': ['count<100'], // Less than 100 failures
    'login_failures': ['count<100'],
  },
};

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const TEST_PHONE_PREFIX = __ENV.TEST_PHONE_PREFIX || '+251914'; // Different prefix for 250-user test
const TEST_PASSWORD = __ENV.TEST_PASSWORD || 'TestPassword123!';

export default function () {
  // Generate unique user details for this iteration
  const timestamp = Date.now();
  const vuId = __VU;
  const iterId = __ITER;
  
  // Create unique username and phone number
  const username = `load250_user_${vuId}_${iterId}_${timestamp}`;
  const phoneNumber = `${TEST_PHONE_PREFIX}${String(vuId).padStart(3, '0')}${String(iterId).padStart(3, '0')}`;
  
  // Generate unique device fingerprint
  const deviceFingerprint = generateDeviceFingerprint(username);

  console.log(`[VU ${vuId}] Registering: ${username} (${phoneNumber})`);

  // Step 1: Register new user
  registrationAttempts.add(1);
  const registerToken = register(BACKEND_URL, username, phoneNumber, TEST_PASSWORD, deviceFingerprint);
  
  if (!registerToken) {
    console.error(`[VU ${vuId}] Registration failed for ${username}`);
    registrationFailures.add(1);
    sleep(5);
    return;
  }

  registrationSuccesses.add(1);
  console.log(`[VU ${vuId}] Registration successful for ${username}`);
  
  // Wait before logging in
  sleep(1);

  // Step 2: Login with the newly registered user
  console.log(`[VU ${vuId}] Logging in as ${username}`);
  const loginToken = login(BACKEND_URL, phoneNumber, TEST_PASSWORD, deviceFingerprint);
  
  if (!loginToken) {
    console.error(`[VU ${vuId}] Login failed for ${username}`);
    sleep(5);
    return;
  }

  console.log(`[VU ${vuId}] Login successful for ${username}`);

  // Think time before next iteration
  sleep(Math.random() * 3 + 2);
}
