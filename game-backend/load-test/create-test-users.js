#!/usr/bin/env node

/**
 * Script to create test users for load testing
 * Usage: node create-test-users.js <backend-url> <number-of-users>
 */

import http from 'k6/http';
import { check } from 'k6';

const BACKEND_URL = __ENV.BACKEND_URL || 'http://localhost:3001';
const NUM_USERS = parseInt(__ENV.NUM_USERS) || 100;
const USERNAME_PREFIX = __ENV.USERNAME_PREFIX || 'loadtest_user';
const PHONE_PREFIX = __ENV.PHONE_PREFIX || '+251911';
const PASSWORD = __ENV.PASSWORD || 'TestPassword123!';

export const options = {
  vus: 1,
  iterations: NUM_USERS,
  thresholds: {
    'http_req_failed': ['rate<0.1'],
  },
};

/**
 * Generate a unique device fingerprint for each user
 */
function generateDeviceFingerprint(userNum) {
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
  ];

  const resolutions = ['1920x1080', '1366x768', '2560x1440', '1440x900', '1536x864'];
  const timezones = ['America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Tokyo', 'Australia/Sydney'];
  const languages = ['en-US', 'en-GB', 'es-ES', 'fr-FR', 'de-DE'];
  const platforms = ['Win32', 'MacIntel', 'Linux x86_64'];
  const webglRenderers = [
    'ANGLE (NVIDIA GeForce GTX 1060 Direct3D11 vs_5_0 ps_5_0)',
    'ANGLE (Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0)',
    'ANGLE (AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0)',
    'Apple GPU',
    'Mesa DRI Intel(R) UHD Graphics 620',
  ];

  return {
    userAgent: userAgents[userNum % userAgents.length],
    screenResolution: resolutions[userNum % resolutions.length],
    timezone: timezones[userNum % timezones.length],
    language: languages[userNum % languages.length],
    platform: platforms[userNum % platforms.length],
    webglRenderer: webglRenderers[userNum % webglRenderers.length],
    canvasFingerprint: `canvas_${userNum}_${Date.now()}`,
    audioFingerprint: `audio_${userNum}_${Date.now()}`,
  };
}

export default function () {
  const userNum = __ITER + 1;
  const username = `${USERNAME_PREFIX}_${userNum}`;
  // Generate phone number: +251911000001, +251911000002, etc.
  const phoneNumber = `${PHONE_PREFIX}${String(userNum).padStart(6, '0')}`;
  const deviceFingerprint = generateDeviceFingerprint(userNum);

  console.log(`Creating user ${userNum}/${NUM_USERS}: ${username} (${phoneNumber})`);

  const response = http.post(
    `${BACKEND_URL}/auth/register`,
    JSON.stringify({
      username: username,
      phoneNumber: phoneNumber,
      password: PASSWORD,
      deviceFingerprint: deviceFingerprint,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  const success = check(response, {
    'User created': (r) => r.status === 200 || r.status === 201,
    'User already exists': (r) => r.status === 409 || r.status === 400,
  });

  if (response.status === 200 || response.status === 201) {
    console.log(`✓ Created user: ${username}`);
  } else if (response.status === 409 || response.status === 400) {
    console.log(`- User already exists: ${username}`);
  } else {
    console.error(`✗ Failed to create user ${username}: ${response.status} - ${response.body}`);
  }
}

export function handleSummary(data) {
  const created = data.metrics.checks.values.passes;
  const failed = data.metrics.checks.values.fails;
  
  console.log('\n' + '='.repeat(60));
  console.log('TEST USER CREATION SUMMARY');
  console.log('='.repeat(60));
  console.log(`Total users processed: ${NUM_USERS}`);
  console.log(`Successfully created/verified: ${created}`);
  console.log(`Failed: ${failed}`);
  console.log('='.repeat(60));
  console.log('\nTest users are ready for load testing!');
  console.log(`Username pattern: ${USERNAME_PREFIX}_1 to ${USERNAME_PREFIX}_${NUM_USERS}`);
  console.log(`Phone pattern: ${PHONE_PREFIX}000001 to ${PHONE_PREFIX}${String(NUM_USERS).padStart(6, '0')}`);
  console.log(`Password: ${PASSWORD}`);
  console.log('='.repeat(60) + '\n');

  return {
    'stdout': JSON.stringify(data, null, 2),
  };
}
