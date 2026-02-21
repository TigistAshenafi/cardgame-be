# Load Testing with k6

This directory contains k6 load testing scripts for the card game backend, designed to simulate 100-500 concurrent users.

## Prerequisites

1. Install k6:
   - **Windows**: `choco install k6` or download from https://k6.io/docs/get-started/installation/
   - **macOS**: `brew install k6`
   - **Linux**: `sudo gpg -k && sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69 && echo "deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main" | sudo tee /etc/apt/sources.list.d/k6.list && sudo apt-get update && sudo apt-get install k6`

2. Install xk6-websockets extension (for WebSocket support):
   ```bash
   go install go.k6.io/xk6/cmd/xk6@latest
   xk6 build --with github.com/grafana/xk6-websockets
   ```

## Important: Device Fingerprinting

The backend uses device fingerprinting to prevent multiple account registrations from the same device. Our load testing framework automatically generates unique device fingerprints for each test user, simulating real users with different devices.

See [DEVICE_FINGERPRINT_BYPASS.md](./DEVICE_FINGERPRINT_BYPASS.md) for technical details.

## Important: Rate Limiting for Load Testing

The backend has environment-based rate limits that automatically adjust for load testing:

**Production (default):**
- Registration: 5 per 15 minutes
- Login: 10 per 15 minutes

**Load Testing (`NODE_ENV=load-test`):**
- Registration: 1000 per 15 minutes  
- Login: 10000 per 15 minutes

### Enable Load Testing Mode

Before running load tests, set the environment variable:

**Option 1: In Render Dashboard**
1. Go to your service → Environment
2. Add: `NODE_ENV` = `load-test`
3. Save and wait for redeploy

**Option 2: In .env file (local testing)**
```bash
NODE_ENV=load-test
```

**⚠️ IMPORTANT:** After load testing, change `NODE_ENV` back to `production` or remove it. See [REVERT_RATE_LIMIT.md](./REVERT_RATE_LIMIT.md) for details.

## Configuration

Copy `.env.example` to `.env` and configure:

```bash
cp .env.example .env
```

Edit `.env` with your backend URL and test parameters.

## Creating Test Users

Before running load tests, create test users with unique device fingerprints:

```bash
# Create 100 test users
k6 run create-test-users.js -e BACKEND_URL=https://card-game-be.onrender.com -e NUM_USERS=100

# Create 500 test users (for heavy load testing)
k6 run create-test-users.js -e BACKEND_URL=https://card-game-be.onrender.com -e NUM_USERS=500
```

Each user will have:
- Username: `loadtest_user_1` to `loadtest_user_N`
- Phone: `+251911000001` to `+251911NNNNNN`
- Password: `TestPassword123!`
- Unique device fingerprint (simulating different devices)

## Test Scenarios

### 1. Light Load (100 concurrent users)
```bash
k6 run scenarios/light-load.js -e BACKEND_URL=https://card-game-be.onrender.com
```
- 100 virtual users
- 10-minute duration
- Gradual ramp-up over 4 minutes

### 2. Medium Load (250 concurrent users)
```bash
k6 run scenarios/medium-load.js -e BACKEND_URL=https://card-game-be.onrender.com
```
- 250 virtual users
- 15-minute duration
- Gradual ramp-up over 5 minutes

### 3. Heavy Load (500 concurrent users)
```bash
k6 run scenarios/heavy-load.js -e BACKEND_URL=https://card-game-be.onrender.com
```
- 500 virtual users
- 15-minute duration
- Gradual ramp-up over 3 minutes

### 4. Stress Test (Progressive load)
```bash
k6 run scenarios/stress-test.js
```
- Starts at 100 users
- Increases to 500+ users
- Tests system breaking point

### 5. Spike Test
```bash
k6 run scenarios/spike-test.js
```
- Sudden traffic spikes
- Tests system resilience

## Custom Configuration

You can override test parameters via environment variables:

```bash
# Run with custom VUs and duration
k6 run -e VUS=300 -e DURATION=600s scenarios/medium-load.js

# Run with custom backend URL
k6 run -e BACKEND_URL=https://your-backend.com scenarios/light-load.js
```

## Metrics

k6 provides comprehensive metrics:

- **Connection metrics**: Connection time, success rate
- **WebSocket metrics**: Message send/receive rates, latency
- **Game metrics**: Match joins, card selections, game completions
- **Error rates**: Failed connections, timeouts, errors

## Output Formats

### Console Output (default)
```bash
k6 run scenarios/light-load.js
```

### JSON Output
```bash
k6 run --out json=results.json scenarios/light-load.js
```

### InfluxDB + Grafana (Real-time monitoring)
```bash
k6 run --out influxdb=http://localhost:8086/k6 scenarios/light-load.js
```

### Cloud (k6 Cloud)
```bash
k6 cloud scenarios/light-load.js
```

## Interpreting Results

Key metrics to watch:

1. **ws_connecting**: WebSocket connection time (should be < 500ms)
2. **ws_msgs_sent/received**: Message throughput
3. **http_req_duration**: API response times
4. **vus**: Active virtual users
5. **iterations**: Completed game sessions
6. **checks**: Validation pass rate (should be > 95%)

## Troubleshooting

### Connection Refused
- Ensure backend is running on the configured URL
- Check firewall settings

### High Error Rates
- Backend may be overloaded
- Check database connection pool
- Monitor Redis performance

### Memory Issues
- Reduce VUs or duration
- Run tests on a machine with more RAM

## Best Practices

1. Start with light load to establish baseline
2. Gradually increase load to find limits
3. Monitor backend resources (CPU, memory, database)
4. Run tests during off-peak hours for production testing
5. Use realistic think times between actions
