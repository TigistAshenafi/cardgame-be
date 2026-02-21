# Authentication Setup for Load Testing

## Overview

Your load tests now support authentication. Before running tests, you need to create test users.

## Quick Start

### Step 1: Create Test Users

Create 100 test users for load testing:

```bash
k6 run \
  -e BACKEND_URL=https://your-backend.com \
  -e NUM_USERS=100 \
  -e USERNAME_PREFIX=loadtest_user \
  -e PASSWORD=TestPassword123! \
  create-test-users.js
```

This creates users: `loadtest_user_1`, `loadtest_user_2`, ..., `loadtest_user_100`

### Step 2: Run Load Tests with Authentication

```bash
k6 run \
  -e BACKEND_URL=https://your-backend.com \
  -e TEST_USERNAME=loadtest_user \
  -e TEST_PASSWORD=TestPassword123! \
  scenarios/light-load.js
```

## Environment Variables

### For Creating Test Users

- `BACKEND_URL` - Your backend API URL (required)
- `NUM_USERS` - Number of test users to create (default: 100)
- `USERNAME_PREFIX` - Prefix for usernames (default: loadtest_user)
- `PASSWORD` - Password for all test users (default: TestPassword123!)

### For Running Load Tests

- `BACKEND_URL` - Your backend API URL (required)
- `TEST_USERNAME` - Username prefix for test users (default: loadtest_user)
- `TEST_PASSWORD` - Password for test users (default: TestPassword123!)

## User Creation Patterns

### Create 100 users (for light load)
```bash
k6 run -e BACKEND_URL=https://your-backend.com -e NUM_USERS=100 create-test-users.js
```

### Create 250 users (for medium load)
```bash
k6 run -e BACKEND_URL=https://your-backend.com -e NUM_USERS=250 create-test-users.js
```

### Create 500 users (for heavy load)
```bash
k6 run -e BACKEND_URL=https://your-backend.com -e NUM_USERS=500 create-test-users.js
```

## How Authentication Works

1. **Each virtual user logs in** at the start of their session
2. **Receives JWT token** from your auth endpoint
3. **Uses token** for all subsequent API requests
4. **Token is included** in Authorization header

## Login Flow

```javascript
// 1. Login
const token = login(BACKEND_URL, username, password);

// 2. Create authenticated client
const client = new GameClient(BACKEND_URL, userId, username, token);

// 3. Make authenticated requests
client.createMatch(10);
client.getAvailableMatches();
client.getBalance();
```

## Troubleshooting

### Login Failures

If you see many login failures:

1. **Check credentials** - Verify username/password are correct
2. **Check auth endpoint** - Ensure `/auth/login` is accessible
3. **Check response format** - Login should return `access_token` or `token`
4. **Check rate limiting** - Your API might be rate limiting login attempts

### 401 Errors After Login

If you get 401 errors after successful login:

1. **Check token format** - Ensure token is being extracted correctly
2. **Check Authorization header** - Should be `Bearer <token>`
3. **Check token expiration** - Tokens might be expiring too quickly
4. **Check JWT validation** - Backend might not be accepting the tokens

### User Creation Failures

If user creation fails:

1. **Check registration endpoint** - Ensure `/auth/register` works
2. **Check validation rules** - Username/email/password requirements
3. **Check database** - Ensure database can handle the load
4. **Run with fewer users** - Try creating 10 users first

## Best Practices

### 1. Use Separate Test Users

Don't use production users for load testing. Always create dedicated test users.

### 2. Clean Up After Testing

Delete test users after load testing:

```sql
DELETE FROM users WHERE username LIKE 'loadtest_user_%';
```

### 3. Use Strong Passwords

Even for test users, use reasonably strong passwords to match your validation rules.

### 4. Monitor Login Performance

Watch the `login_time` metric to ensure authentication isn't a bottleneck:

```
login_time............: avg=200ms  p(95)=500ms
```

### 5. Handle Token Expiration

If tests run longer than token expiration time, implement token refresh logic.

## Advanced: Token Refresh

If your tokens expire during long tests, add refresh logic:

```javascript
export function refreshToken(baseUrl, refreshToken) {
  const response = http.post(
    `${baseUrl}/auth/refresh`,
    JSON.stringify({ refresh_token: refreshToken }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  
  if (response.status === 200) {
    const data = JSON.parse(response.body);
    return data.access_token;
  }
  return null;
}
```

## Security Notes

⚠️ **Important Security Considerations:**

1. **Never commit credentials** - Don't put real passwords in code
2. **Use environment variables** - Always pass credentials via env vars
3. **Separate test environment** - Run load tests against staging, not production
4. **Clean up test data** - Delete test users and matches after testing
5. **Monitor for abuse** - Watch for unusual patterns during testing

## Example: Complete Test Run

```bash
# 1. Create test users
k6 run \
  -e BACKEND_URL=https://staging.your-backend.com \
  -e NUM_USERS=100 \
  create-test-users.js

# 2. Run light load test
k6 run \
  -e BACKEND_URL=https://staging.your-backend.com \
  -e TEST_USERNAME=loadtest_user \
  -e TEST_PASSWORD=TestPassword123! \
  scenarios/light-load.js

# 3. Run medium load test
k6 run \
  -e BACKEND_URL=https://staging.your-backend.com \
  -e TEST_USERNAME=loadtest_user \
  -e TEST_PASSWORD=TestPassword123! \
  scenarios/medium-load.js

# 4. Clean up (run SQL query to delete test users)
```

## Metrics to Watch

With authentication enabled, monitor these additional metrics:

- `login_attempts` - Total login attempts
- `login_failures` - Failed login attempts
- `login_time` - Time to complete login (should be < 500ms)
- `login_failures/login_attempts` - Login failure rate (should be < 1%)

## Next Steps

1. Create test users for your environment
2. Run a small test (10 users) to verify authentication works
3. Gradually increase load (50 → 100 → 250 → 500 users)
4. Monitor backend performance and optimize as needed
