# Load Test Results Guide

## Understanding k6 Metrics

### HTTP Metrics
- **http_req_duration**: Time from request start to response end
  - p(95) < 2000ms: 95% of requests complete within 2 seconds
  - p(99) < 3000ms: 99% of requests complete within 3 seconds
  
- **http_req_failed**: Percentage of failed HTTP requests
  - Should be < 5% for healthy system

- **http_reqs**: Total number of HTTP requests made
  - Higher is better (more throughput)

### Custom Game Metrics
- **match_creations**: Number of matches created
- **match_joins**: Number of successful match joins
- **card_selections**: Number of card selections made
- **game_completions**: Number of completed games
- **success_rate**: Overall success rate of operations
- **api_errors**: Number of API errors encountered

### Performance Indicators

#### Excellent Performance
```
http_req_duration..........: p(95) < 500ms
http_req_failed............: rate < 1%
success_rate...............: rate > 98%
api_errors.................: count < 10
```

#### Good Performance
```
http_req_duration..........: p(95) < 1000ms
http_req_failed............: rate < 3%
success_rate...............: rate > 95%
api_errors.................: count < 50
```

#### Acceptable Performance
```
http_req_duration..........: p(95) < 2000ms
http_req_failed............: rate < 5%
success_rate...............: rate > 90%
api_errors.................: count < 100
```

#### Poor Performance (Needs Investigation)
```
http_req_duration..........: p(95) > 2000ms
http_req_failed............: rate > 5%
success_rate...............: rate < 90%
api_errors.................: count > 100
```

## Common Issues and Solutions

### High Response Times
**Symptoms**: http_req_duration p(95) > 2000ms

**Possible Causes**:
1. Database connection pool exhausted
2. Redis performance issues
3. CPU/Memory constraints
4. Network latency

**Solutions**:
- Increase database connection pool size
- Add Redis caching for frequently accessed data
- Scale horizontally (add more servers)
- Optimize database queries

### High Error Rates
**Symptoms**: http_req_failed > 5% or api_errors > 100

**Possible Causes**:
1. Backend crashes under load
2. Database timeouts
3. Rate limiting triggered
4. Insufficient resources

**Solutions**:
- Check backend logs for errors
- Increase timeout values
- Add retry logic
- Scale resources

### Low Throughput
**Symptoms**: http_reqs much lower than expected

**Possible Causes**:
1. Backend bottleneck
2. Database slow queries
3. Network issues
4. Resource constraints

**Solutions**:
- Profile backend code
- Add database indexes
- Optimize queries
- Increase server resources

## Interpreting Test Results

### Light Load (100 users)
Expected baseline performance:
- http_req_duration p(95): 200-500ms
- success_rate: > 98%
- http_req_failed: < 1%

### Medium Load (250 users)
Expected performance:
- http_req_duration p(95): 500-1000ms
- success_rate: > 95%
- http_req_failed: < 3%

### Heavy Load (500 users)
Expected performance:
- http_req_duration p(95): 1000-2000ms
- success_rate: > 90%
- http_req_failed: < 5%

## Monitoring During Tests

### Backend Metrics to Watch
1. **CPU Usage**: Should stay < 80%
2. **Memory Usage**: Should stay < 85%
3. **Database Connections**: Should not hit pool limit
4. **Redis Memory**: Should not exceed available RAM
5. **Network I/O**: Monitor for saturation

### Database Metrics
1. **Query Time**: Average query time should be < 100ms
2. **Connection Pool**: Should have available connections
3. **Lock Waits**: Should be minimal
4. **Slow Queries**: Identify and optimize

### Application Metrics
1. **Request Queue**: Should not grow unbounded
2. **Error Logs**: Monitor for exceptions
3. **Response Times**: Track per-endpoint
4. **Active Connections**: Monitor WebSocket connections

## Optimization Recommendations

### Based on Results

#### If p(95) > 2000ms:
1. Add caching layer (Redis)
2. Optimize database queries
3. Add database indexes
4. Consider read replicas

#### If error rate > 5%:
1. Increase timeout values
2. Add circuit breakers
3. Implement retry logic
4. Scale horizontally

#### If throughput is low:
1. Profile application code
2. Optimize hot paths
3. Add connection pooling
4. Consider async processing

## Next Steps After Testing

1. **Document Baseline**: Record current performance metrics
2. **Identify Bottlenecks**: Use profiling tools
3. **Optimize**: Address identified issues
4. **Re-test**: Verify improvements
5. **Monitor Production**: Set up alerts based on test thresholds
