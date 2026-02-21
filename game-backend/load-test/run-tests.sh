#!/bin/bash

# Bash script to run k6 load tests
# Usage: ./run-tests.sh [test-name]

set -e

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# Default values
TEST_NAME="${1:-light}"
BACKEND_URL="${BACKEND_URL:-http://localhost:3001}"
WEBSOCKET_URL="${WEBSOCKET_URL:-ws://localhost:3001}"
OUTPUT_FORMAT="${OUTPUT_FORMAT:-console}"

print_header() {
    echo -e "\n${CYAN}============================================================${NC}"
    echo -e "${CYAN}$1${NC}"
    echo -e "${CYAN}============================================================${NC}\n"
}

run_k6_test() {
    local scenario_file=$1
    local test_description=$2
    
    print_header "Running: $test_description"
    
    export BACKEND_URL
    export WEBSOCKET_URL
    
    local output_args=""
    if [ "$OUTPUT_FORMAT" = "json" ]; then
        local timestamp=$(date +%Y%m%d-%H%M%S)
        local output_file="results/${TEST_NAME}-${timestamp}.json"
        mkdir -p results
        output_args="--out json=$output_file"
        echo -e "${YELLOW}Results will be saved to: $output_file${NC}"
    fi
    
    echo -e "${YELLOW}Backend URL: $BACKEND_URL${NC}"
    echo -e "${YELLOW}WebSocket URL: $WEBSOCKET_URL${NC}\n"
    
    if k6 run $output_args "$scenario_file"; then
        echo -e "\n${GREEN}✓ Test completed successfully${NC}"
    else
        echo -e "\n${RED}✗ Test failed${NC}"
        exit 1
    fi
}

# Check if k6 is installed
echo -e "${YELLOW}Checking k6 installation...${NC}"
if ! command -v k6 &> /dev/null; then
    echo -e "${RED}✗ k6 is not installed!${NC}"
    echo -e "${YELLOW}Please install k6 from: https://k6.io/docs/get-started/installation/${NC}"
    exit 1
fi
K6_VERSION=$(k6 version)
echo -e "${GREEN}✓ k6 is installed: $K6_VERSION${NC}\n"

# Change to script directory
cd "$(dirname "$0")"

# Run tests
case $TEST_NAME in
    light)
        run_k6_test "scenarios/light-load.js" "Light Load Test (100 users)"
        ;;
    medium)
        run_k6_test "scenarios/medium-load.js" "Medium Load Test (250 users)"
        ;;
    heavy)
        run_k6_test "scenarios/heavy-load.js" "Heavy Load Test (500 users)"
        ;;
    stress)
        run_k6_test "scenarios/stress-test.js" "Stress Test (Progressive Load)"
        ;;
    spike)
        run_k6_test "scenarios/spike-test.js" "Spike Test (Sudden Traffic)"
        ;;
    realistic)
        run_k6_test "scenarios/realistic-gameplay.js" "Realistic Gameplay Test"
        ;;
    all)
        print_header "Running All Load Tests"
        run_k6_test "scenarios/light-load.js" "Light Load Test (100 users)"
        sleep 30
        run_k6_test "scenarios/medium-load.js" "Medium Load Test (250 users)"
        sleep 30
        run_k6_test "scenarios/heavy-load.js" "Heavy Load Test (500 users)"
        ;;
    *)
        echo -e "${RED}Unknown test: $TEST_NAME${NC}"
        echo "Usage: $0 [light|medium|heavy|stress|spike|realistic|all]"
        exit 1
        ;;
esac

print_header "Load Testing Complete"
