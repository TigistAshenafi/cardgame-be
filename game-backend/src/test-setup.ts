// Test setup for property-based testing with fast-check
import * as fc from 'fast-check';

// Configure fast-check for consistent property testing
fc.configureGlobal({
  numRuns: 100, // Minimum 100 iterations per property test
  verbose: true,
  seed: 42, // Fixed seed for reproducible tests in CI
});

// Global test utilities
export const testConfig = {
  propertyTestRuns: 100,
  timeout: 10000,
};

// Helper function to create test tags for property tests
export function createPropertyTestTag(
  featureName: string,
  propertyNumber: number,
  propertyText: string,
): string {
  return `Feature: ${featureName}, Property ${propertyNumber}: ${propertyText}`;
}
