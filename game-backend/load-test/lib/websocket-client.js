import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend, Rate } from 'k6/metrics';

// Custom metrics
export const matchCreations = new Counter('match_creations');
export const matchJoins = new Counter('match_joins');
export const cardSelections = new Counter('card_selections');
export const gameCompletions = new Counter('game_completions');
export const apiErrors = new Counter('api_errors');
export const loginAttempts = new Counter('login_attempts');
export const loginFailures = new Counter('login_failures');
export const matchJoinTime = new Trend('match_join_time');
export const cardSelectionTime = new Trend('card_selection_time');
export const matchCreationTime = new Trend('match_creation_time');
export const loginTime = new Trend('login_time');
export const successRate = new Rate('success_rate');

/**
 * Login to get authentication token using phone number
 */
export function login(baseUrl, phoneNumber, password, deviceFingerprint = null) {
  const startTime = Date.now();
  loginAttempts.add(1);

  // Generate device fingerprint if not provided
  if (!deviceFingerprint) {
    deviceFingerprint = generateDeviceFingerprint(phoneNumber);
  }

  const response = http.post(
    `${baseUrl}/auth/login`,
    JSON.stringify({
      phoneNumber: phoneNumber,
      password: password,
      deviceFingerprint: deviceFingerprint,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  const duration = Date.now() - startTime;
  loginTime.add(duration);

  const success = check(response, {
    'Login successful': (r) => r.status === 200 || r.status === 201,
  });

  if (success) {
    try {
      const body = JSON.parse(response.body);
      // Response structure: { success, data: { success, user, token }, message }
      if (body.success && body.data) {
        return body.data.token;
      }
      console.error(`Login response missing token: ${JSON.stringify(body)}`);
      loginFailures.add(1);
      return null;
    } catch (e) {
      console.error(`Failed to parse login response: ${e}`);
      loginFailures.add(1);
      return null;
    }
  } else {
    loginFailures.add(1);
    console.error(`Login failed: ${response.status} - ${response.body}`);
    return null;
  }
}

/**
 * Generate a unique device fingerprint for load testing
 */
export function generateDeviceFingerprint(userId) {
  // Generate unique but realistic device fingerprints for each user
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

  // Use userId as seed for consistent but unique fingerprints
  const seed = parseInt(userId.replace(/\D/g, '')) || Math.floor(Math.random() * 10000);
  
  return {
    userAgent: userAgents[seed % userAgents.length],
    screenResolution: resolutions[seed % resolutions.length],
    timezone: timezones[seed % timezones.length],
    language: languages[seed % languages.length],
    platform: platforms[seed % platforms.length],
    webglRenderer: webglRenderers[seed % webglRenderers.length],
    canvasFingerprint: `canvas_${seed}_${Date.now()}`,
    audioFingerprint: `audio_${seed}_${Date.now()}`,
  };
}

/**
 * Register a new user with username, phone number, and password
 */
export function register(baseUrl, username, phoneNumber, password, deviceFingerprint = null) {
  // Generate device fingerprint if not provided
  if (!deviceFingerprint) {
    deviceFingerprint = generateDeviceFingerprint(username);
  }

  const response = http.post(
    `${baseUrl}/auth/register`,
    JSON.stringify({
      username: username,
      phoneNumber: phoneNumber,
      password: password,
      deviceFingerprint: deviceFingerprint,
    }),
    {
      headers: { 'Content-Type': 'application/json' },
    }
  );

  const success = check(response, {
    'Registration successful': (r) => r.status === 200 || r.status === 201,
  });

  if (success) {
    try {
      const body = JSON.parse(response.body);
      // Response structure: { success, data: { success, user, token }, message }
      if (body.success && body.data) {
        return body.data.token;
      }
      console.error(`Registration response missing token: ${JSON.stringify(body)}`);
      return null;
    } catch (e) {
      console.error(`Failed to parse registration response: ${e}`);
      return null;
    }
  } else {
    console.error(`Registration failed: ${response.status} - ${response.body}`);
    return null;
  }
}

/**
 * HTTP-based Game Client for k6 load testing
 * Uses REST API instead of WebSocket for better k6 compatibility
 */
export class GameClient {
  constructor(baseUrl, userId, username, authToken = null) {
    this.baseUrl = baseUrl;
    this.userId = userId;
    this.username = username;
    this.authToken = authToken;
    this.matchId = null;
  }

  /**
   * Get request headers
   */
  getHeaders() {
    const headers = {
      'Content-Type': 'application/json',
    };
    
    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }
    
    return headers;
  }

  /**
   * Create a new match
   */
  createMatch(stakeAmount = 10) {
    const startTime = Date.now();
    
    const payload = JSON.stringify({
      stakeAmount: stakeAmount,
    });

    const response = http.post(
      `${this.baseUrl}/matchmaking/create`,
      payload,
      { headers: this.getHeaders() }
    );

    const duration = Date.now() - startTime;
    matchCreationTime.add(duration);

    const success = check(response, {
      'Match created': (r) => r.status === 201,
    });

    if (success) {
      matchCreations.add(1);
      successRate.add(1);
      try {
        const data = JSON.parse(response.body);
        this.matchId = data.id;
        return data;
      } catch (e) {
        console.error(`Failed to parse match creation response: ${e}`);
      }
    } else {
      apiErrors.add(1);
      successRate.add(0);
      console.error(`Match creation failed: ${response.status} - ${response.body}`);
    }

    return null;
  }

  /**
   * Get available matches
   */
  getAvailableMatches() {
    const response = http.get(
      `${this.baseUrl}/matchmaking/available`,
      { headers: this.getHeaders() }
    );

    const success = check(response, {
      'Got available matches': (r) => r.status === 200,
    });

    if (success) {
      successRate.add(1);
      try {
        return JSON.parse(response.body);
      } catch (e) {
        console.error(`Failed to parse matches: ${e}`);
      }
    } else {
      apiErrors.add(1);
      successRate.add(0);
    }

    return [];
  }

  /**
   * Join an existing match
   */
  joinMatch(matchId) {
    const startTime = Date.now();
    this.matchId = matchId;

    const response = http.post(
      `${this.baseUrl}/matchmaking/join/${matchId}`,
      null,
      { headers: this.getHeaders() }
    );

    const duration = Date.now() - startTime;
    matchJoinTime.add(duration);

    const success = check(response, {
      'Match joined': (r) => r.status === 200 || r.status === 201,
    });

    if (success) {
      matchJoins.add(1);
      successRate.add(1);
      try {
        return JSON.parse(response.body);
      } catch (e) {
        console.error(`Failed to parse join response: ${e}`);
      }
    } else {
      apiErrors.add(1);
      successRate.add(0);
      console.error(`Match join failed: ${response.status} - ${response.body}`);
    }

    return null;
  }

  /**
   * Get match details
   */
  getMatch(matchId) {
    const response = http.get(
      `${this.baseUrl}/matchmaking/match/${matchId}`,
      { headers: this.getHeaders() }
    );

    const success = check(response, {
      'Got match details': (r) => r.status === 200,
    });

    if (success) {
      successRate.add(1);
      try {
        return JSON.parse(response.body);
      } catch (e) {
        console.error(`Failed to parse match details: ${e}`);
      }
    } else {
      apiErrors.add(1);
      successRate.add(0);
    }

    return null;
  }

  /**
   * Simulate card selection
   * Note: This simulates the action since WebSocket isn't available
   */
  selectCard(cardId) {
    const startTime = Date.now();
    
    // Simulate card selection delay
    sleep(0.1);
    
    const duration = Date.now() - startTime;
    cardSelectionTime.add(duration);
    cardSelections.add(1);
    successRate.add(1);

    return true;
  }

  /**
   * Play a full game simulation (5 rounds)
   */
  playFullGame(thinkTimeMin = 2, thinkTimeMax = 5) {
    const cards = [1, 2, 3, 4, 5];
    
    for (let i = 0; i < 5; i++) {
      const cardId = cards[i];
      this.selectCard(cardId);

      // Think time between card selections
      const thinkTime = Math.random() * (thinkTimeMax - thinkTimeMin) + thinkTimeMin;
      sleep(thinkTime);
    }

    gameCompletions.add(1);
  }

  /**
   * Cancel a match
   */
  cancelMatch(matchId) {
    const response = http.del(
      `${this.baseUrl}/matchmaking/cancel/${matchId}`,
      null,
      { headers: this.getHeaders() }
    );

    const success = check(response, {
      'Match cancelled': (r) => r.status === 200,
    });

    if (success) {
      successRate.add(1);
    } else {
      apiErrors.add(1);
      successRate.add(0);
    }

    return success;
  }

  /**
   * Get user balance
   */
  getBalance() {
    const response = http.get(
      `${this.baseUrl}/tokens/balance`,
      { headers: this.getHeaders() }
    );

    const success = check(response, {
      'Got balance': (r) => r.status === 200,
    });

    if (success) {
      successRate.add(1);
      try {
        return JSON.parse(response.body);
      } catch (e) {
        console.error(`Failed to parse balance: ${e}`);
      }
    } else {
      apiErrors.add(1);
      successRate.add(0);
    }

    return null;
  }
}

/**
 * Helper function to generate random user ID
 */
export function generateUserId(vuId, iteration) {
  return `loadtest-user-${vuId}-${iteration}-${Date.now()}`;
}

/**
 * Helper function to generate random username
 */
export function generateUsername(vuId) {
  return `Player${vuId}`;
}

/**
 * Helper function to get random match ID from pool
 */
export function getRandomMatchId(poolSize = 50) {
  const matchIndex = Math.floor(Math.random() * poolSize) + 1;
  return `match-${matchIndex}`;
}
