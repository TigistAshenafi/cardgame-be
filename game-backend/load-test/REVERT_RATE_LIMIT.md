# ⚠️ IMPORTANT: Environment-Based Rate Limits

## How It Works

Rate limits are now automatically adjusted based on the `NODE_ENV` environment variable:

**Production (default):**
- Registration: 5 per 15 minutes
- Login: 10 per 15 minutes

**Load Testing (`NODE_ENV=load-test`):**
- Registration: 1000 per 15 minutes
- Login: 10000 per 15 minutes

## Implementation

**File:** `card-game-BE/game-backend/src/modules/auth/auth.controller.ts`

```typescript
@RateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'load-test' ? 1000 : 5,
  message: 'Too many registration attempts.',
})
```

## For Load Testing

### Option 1: Set Environment Variable (Recommended)

Add to your `.env` file or deployment environment:
```bash
NODE_ENV=load-test
```

Then deploy and run your load tests.

### Option 2: Render Environment Variable

In Render dashboard:
1. Go to your service
2. Environment → Add Environment Variable
3. Key: `NODE_ENV`, Value: `load-test`
4. Save and redeploy

### Option 3: Local Testing

```bash
# Set for current session
export NODE_ENV=load-test

# Or run with inline env var
NODE_ENV=load-test npm run start:dev
```

## After Load Testing

**IMPORTANT:** Change `NODE_ENV` back to `production` (or remove it to use default):

```bash
NODE_ENV=production
```

Or in Render, change the value to `production` or delete the environment variable.

## Why This Matters

The rate limits protect against:
- **Brute force attacks** - Attackers trying thousands of password combinations
- **Account creation abuse** - Bots creating fake accounts
- **DDoS attacks** - Overwhelming your server with requests
- **Resource exhaustion** - Consuming database connections and CPU

With `NODE_ENV=load-test`, these protections are disabled. Never use this in production with real users.

## Security Best Practices

1. ✅ Use `load-test` environment only for testing
2. ✅ Always revert to `production` after testing
3. ✅ Never expose load-test environment to public internet
4. ✅ Use separate deployment/environment for load testing
5. ✅ Monitor for unauthorized environment changes

## Quick Check

To verify current rate limits, check your environment:
```bash
echo $NODE_ENV
```

If it shows `load-test` in production, change it immediately!
