# Device Fingerprint Bypass for Load Testing

## Problem
The backend uses device fingerprinting to prevent multiple account registrations from the same device. This was blocking load test user creation after 5 registrations because all requests appeared to come from the same device.

## Solution
Updated the k6 load testing framework to generate unique device fingerprints for each test user, simulating real users with different devices.

## Changes Made

### 1. Updated `lib/websocket-client.js`
- Added `generateDeviceFingerprint(userId)` function that creates unique but realistic device fingerprints
- Updated `register()` function to accept and send device fingerprints
- Updated `login()` function to accept and send device fingerprints
- Each user gets a consistent fingerprint based on their userId

### 2. Updated `create-test-users.js`
- Now generates unique device fingerprints for each user during registration
- Each user appears to come from a different device with unique:
  - User agent (Chrome, Firefox, Safari on different OS)
  - Screen resolution
  - Timezone
  - Language
  - Platform
  - WebGL renderer
  - Canvas fingerprint
  - Audio fingerprint

### 3. Updated Test Scenarios
- `scenarios/light-load.js` now includes device fingerprints during login
- Other scenarios will need similar updates

## Device Fingerprint Details

The generated fingerprints rotate through realistic values:

**User Agents:**
- Chrome on Windows
- Chrome on macOS
- Chrome on Linux
- Firefox on Windows
- Safari on macOS

**Screen Resolutions:**
- 1920x1080, 1366x768, 2560x1440, 1440x900, 1536x864

**Timezones:**
- America/New_York, America/Los_Angeles, Europe/London, Asia/Tokyo, Australia/Sydney

**Platforms:**
- Win32, MacIntel, Linux x86_64

**WebGL Renderers:**
- NVIDIA, Intel, AMD, Apple GPU, Mesa DRI

## Usage

### Create Test Users (Now Works!)
```bash
cd card-game-BE/game-backend/load-test
k6 run create-test-users.js -e BACKEND_URL=https://card-game-be.onrender.com -e NUM_USERS=100
```

Each user will have a unique device fingerprint, bypassing the device-based rate limiting.

### Run Load Tests
```bash
# Light load (100 users)
k6 run scenarios/light-load.js -e BACKEND_URL=https://card-game-be.onrender.com

# Medium load (250 users)
k6 run scenarios/medium-load.js -e BACKEND_URL=https://card-game-be.onrender.com

# Heavy load (500 users)
k6 run scenarios/heavy-load.js -e BACKEND_URL=https://card-game-be.onrender.com
```

## Security Note

This approach is specifically for load testing purposes. In production:
- Device fingerprinting still works to prevent abuse
- Each real user has their own unique device fingerprint
- The backend's security measures remain intact
- Load testing simulates legitimate users with different devices

## Next Steps

1. Create 100+ test users using the updated script
2. Run load tests with the scenarios
3. Monitor backend performance metrics
4. Adjust rate limits if needed for production traffic patterns
