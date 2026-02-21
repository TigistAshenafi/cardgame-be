# Quick Start Guide - Load Testing

## TL;DR

The rate limiting issue was caused by device fingerprinting. All requests appeared to come from the same device. Now fixed with environment-based rate limits!

## What Changed

✅ Added unique device fingerprint generation for each test user
✅ Updated registration to include device fingerprints
✅ Updated login to include device fingerprints
✅ Implemented environment-based rate limits (no manual changes needed!)
✅ Each user now simulates a different device (different browser, OS, screen, etc.)

## Before You Start

### Step 0: Enable Load Testing Mode

Set the environment variable to enable high rate limits:

**In Render Dashboard:**
1. Go to your service → Environment
2. Add environment variable: `NODE_ENV` = `load-test`
3. Save and wait for automatic redeploy (~2-5 minutes)

**For Local Testing:**
```bash
export NODE_ENV=load-test
# or add to .env file: NODE_ENV=load-test
```

**⚠️ CRITICAL:** After testing, change `NODE_ENV` back to `production` or remove it!

## Run This Now

### Step 1: Create Test Users (100 users)
```bash
cd card-game-BE/game-backend/load-test
k6 run create-test-users.js -e BACKEND_URL=https://card-game-be.onrender.com -e NUM_USERS=100
```

This should now work without hitting the rate limit! Each user has a unique device fingerprint.

### Step 2: Run Light Load Test
```bash
k6 run scenarios/light-load.js -e BACKEND_URL=https://card-game-be.onrender.com
```

### Step 3: Check Results
Look for:
- ✅ Success rate > 90%
- ✅ P95 response time < 2 seconds
- ✅ Error rate < 5%

## What's Next

Once the light load test passes:

1. **Create more users** (for heavier tests):
   ```bash
   k6 run create-test-users.js -e BACKEND_URL=https://card-game-be.onrender.com -e NUM_USERS=500
   ```

2. **Run medium load** (250 users):
   ```bash
   k6 run scenarios/medium-load.js -e BACKEND_URL=https://card-game-be.onrender.com
   ```

3. **Run heavy load** (500 users):
   ```bash
   k6 run scenarios/heavy-load.js -e BACKEND_URL=https://card-game-be.onrender.com
   ```

4. **Run stress test** (progressive load):
   ```bash
   k6 run scenarios/stress-test.js -e BACKEND_URL=https://card-game-be.onrender.com
   ```

5. **Run spike test** (sudden traffic spike):
   ```bash
   k6 run scenarios/spike-test.js -e BACKEND_URL=https://card-game-be.onrender.com
   ```

## After Load Testing

**⚠️ CRITICAL SECURITY STEP:**

Change `NODE_ENV` back to `production` in Render dashboard or remove the environment variable entirely. This restores production rate limits:
- Registration: 5 per 15 minutes (was 1000)
- Login: 10 per 15 minutes (was 10000)

See [REVERT_RATE_LIMIT.md](./REVERT_RATE_LIMIT.md) for why this is critical.

## Technical Details

See [DEVICE_FINGERPRINT_BYPASS.md](./DEVICE_FINGERPRINT_BYPASS.md) for how device fingerprinting works.

## Troubleshooting

**Still getting rate limited?**
- Verify `NODE_ENV=load-test` is set in your environment
- Check backend logs to confirm environment variable
- Wait for Render to finish redeploying after env var change

**Login failures?**
- Verify test users were created successfully
- Check phone number format: `+251911XXXXXX`
- Verify password: `TestPassword123!`

**High error rates?**
- Backend might be under heavy load
- Check backend logs for errors
- Reduce concurrent users and try again
