import { Test, TestingModule } from '@nestjs/testing';
import * as fc from 'fast-check';
import { GameService } from './game.service';
import { GAME_CONSTANTS } from '../../types';
import { createPropertyTestTag } from '../../test-setup';

describe('GameService Property Tests', () => {
  let service: GameService;

  // Arbitraries for property testing
  const usernameArb = fc
    .string({ minLength: 3, maxLength: 20 })
    .filter((s) => s.trim().length >= 3);
  const matchIdArb = fc.uuid();
  const cardNumberArb = fc.integer({
    min: GAME_CONSTANTS.CARD_RANGE[0],
    max: GAME_CONSTANTS.CARD_RANGE[1],
  });

  // Generator for two different user IDs and usernames
  const differentUsersArb = fc
    .tuple(fc.uuid(), fc.uuid(), usernameArb, usernameArb)
    .filter(([id1, id2, name1, name2]) => id1 !== id2 && name1 !== name2);

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GameService],
    }).compile();

    service = module.get<GameService>(GameService);
  });

  describe(
    createPropertyTestTag(
      'multiplayer-card-game',
      8,
      'Card dealing initialization',
    ),
    () => {
      it('should deal exactly 5 cards numbered 1-5 to each player for any game creation', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
            ) => {
              // Act
              const gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );

              // Assert - Each player should receive exactly 5 cards numbered 1 through 5
              expect(gameState.players).toHaveLength(2);

              gameState.players.forEach((player) => {
                expect(player.cards).toHaveLength(5);
                expect(player.cards).toEqual([1, 2, 3, 4, 5]);
                expect(player.score).toBe(0);
                expect(player.connected).toBe(true);
                expect(player.selectedCard).toBeUndefined();
              });

              // Game should be initialized properly
              expect(gameState.matchId).toBe(matchId);
              expect(gameState.currentRound).toBe(1);
              expect(gameState.gamePhase).toBe('card_selection');
              expect(gameState.rounds).toHaveLength(GAME_CONSTANTS.MAX_ROUNDS);

              // All rounds should be initialized as incomplete
              gameState.rounds.forEach((round, index) => {
                expect(round.roundNumber).toBe(index + 1);
                expect(round.completed).toBe(false);
                expect(round.player1Card).toBeUndefined();
                expect(round.player2Card).toBeUndefined();
                expect(round.winnerId).toBeUndefined();
              });
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should create unique game states for any different match parameters', () => {
        fc.assert(
          fc.property(
            fc.tuple(matchIdArb, differentUsersArb),
            fc.tuple(matchIdArb, differentUsersArb),
            (
              [matchId1, [p1Id1, p2Id1, p1Name1, p2Name1]],
              [matchId2, [p1Id2, p2Id2, p1Name2, p2Name2]],
            ) => {
              fc.pre(
                matchId1 !== matchId2 || p1Id1 !== p1Id2 || p2Id1 !== p2Id2,
              );

              // Act
              const gameState1 = service.createGame(
                matchId1,
                p1Id1,
                p2Id1,
                p1Name1,
                p2Name1,
              );
              const gameState2 = service.createGame(
                matchId2,
                p1Id2,
                p2Id2,
                p1Name2,
                p2Name2,
              );

              // Assert - Game states should be independent
              expect(gameState1.matchId).toBe(matchId1);
              expect(gameState2.matchId).toBe(matchId2);

              // Both should have proper card initialization
              [gameState1, gameState2].forEach((gameState) => {
                gameState.players.forEach((player) => {
                  expect(player.cards).toEqual([1, 2, 3, 4, 5]);
                });
              });
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );

  describe(
    createPropertyTestTag('multiplayer-card-game', 9, 'Round scoring accuracy'),
    () => {
      it('should award 1 point to player with higher card for any card combination', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            cardNumberArb,
            cardNumberArb,
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
              card1,
              card2,
            ) => {
              // Arrange
              const gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );

              // Act - Calculate round winner
              const result = service.calculateRoundWinnerWithContext(
                gameState,
                card1,
                card2,
              );

              // Assert - Higher card should win, ties should have no winner
              if (card1 > card2) {
                expect(result.winnerId).toBe(player1Id);
              } else if (card2 > card1) {
                expect(result.winnerId).toBe(player2Id);
              } else {
                // Tie case
                expect(result.winnerId).toBeUndefined();
              }
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should maintain score consistency after any sequence of rounds', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            fc.array(fc.tuple(cardNumberArb, cardNumberArb), {
              minLength: 1,
              maxLength: 5,
            }),
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
              cardPairs,
            ) => {
              // Arrange
              let gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );
              let expectedPlayer1Score = 0;
              let expectedPlayer2Score = 0;

              // Act - Play through the card pairs
              for (const [card1, card2] of cardPairs) {
                // Skip if cards are not available to players
                if (
                  !gameState.players[0].cards.includes(card1) ||
                  !gameState.players[1].cards.includes(card2)
                ) {
                  continue;
                }

                // Select cards
                const selectResult1 = service.selectCard(
                  gameState,
                  player1Id,
                  card1,
                );
                if (!selectResult1.success) continue;
                gameState = selectResult1.gameState;

                const selectResult2 = service.selectCard(
                  gameState,
                  player2Id,
                  card2,
                );
                if (!selectResult2.success) continue;
                gameState = selectResult2.gameState;

                // Calculate expected scores
                if (card1 > card2) {
                  expectedPlayer1Score += 1;
                } else if (card2 > card1) {
                  expectedPlayer2Score += 1;
                }
                // Ties don't change scores

                // Advance to next round if not complete
                if (gameState.currentRound < GAME_CONSTANTS.MAX_ROUNDS) {
                  const advanceResult = service.advanceToNextRound(gameState);
                  gameState = advanceResult.gameState;
                }
              }

              // Assert - Scores should match expected values
              expect(gameState.players[0].score).toBe(expectedPlayer1Score);
              expect(gameState.players[1].score).toBe(expectedPlayer2Score);
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );

  describe(
    createPropertyTestTag(
      'multiplayer-card-game',
      10,
      'Card removal after rounds',
    ),
    () => {
      it('should remove used cards from both players hands after any round completion', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            cardNumberArb,
            cardNumberArb,
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
              card1,
              card2,
            ) => {
              // Arrange
              let gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );

              // Ensure both players have the cards they want to play
              fc.pre(
                gameState.players[0].cards.includes(card1) &&
                  gameState.players[1].cards.includes(card2),
              );

              const initialPlayer1Cards = [...gameState.players[0].cards];
              const initialPlayer2Cards = [...gameState.players[1].cards];

              // Act - Play a complete round
              const selectResult1 = service.selectCard(
                gameState,
                player1Id,
                card1,
              );
              expect(selectResult1.success).toBe(true);
              gameState = selectResult1.gameState;

              const selectResult2 = service.selectCard(
                gameState,
                player2Id,
                card2,
              );
              expect(selectResult2.success).toBe(true);
              gameState = selectResult2.gameState;

              // Assert - Used cards should be removed from both players' hands
              expect(gameState.players[0].cards).not.toContain(card1);
              expect(gameState.players[1].cards).not.toContain(card2);

              // Players should have one less card each
              expect(gameState.players[0].cards.length).toBe(
                initialPlayer1Cards.length - 1,
              );
              expect(gameState.players[1].cards.length).toBe(
                initialPlayer2Cards.length - 1,
              );

              // All other cards should still be present
              const remainingPlayer1Cards = initialPlayer1Cards.filter(
                (c) => c !== card1,
              );
              const remainingPlayer2Cards = initialPlayer2Cards.filter(
                (c) => c !== card2,
              );
              expect(gameState.players[0].cards.sort()).toEqual(
                remainingPlayer1Cards.sort(),
              );
              expect(gameState.players[1].cards.sort()).toEqual(
                remainingPlayer2Cards.sort(),
              );

              // Selected cards should be cleared for next round
              expect(gameState.players[0].selectedCard).toBeUndefined();
              expect(gameState.players[1].selectedCard).toBeUndefined();
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should prevent reuse of cards that have been played in previous rounds', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            fc.array(fc.tuple(cardNumberArb, cardNumberArb), {
              minLength: 2,
              maxLength: 5,
            }),
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
              cardPairs,
            ) => {
              // Arrange
              let gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );
              const player1UsedCards = new Set<number>();
              const player2UsedCards = new Set<number>();

              // Act - Play through multiple rounds
              for (
                let i = 0;
                i < cardPairs.length &&
                gameState.currentRound <= GAME_CONSTANTS.MAX_ROUNDS;
                i++
              ) {
                const [card1, card2] = cardPairs[i];

                // Skip if cards are already used by the respective players or not available
                if (
                  player1UsedCards.has(card1) ||
                  player2UsedCards.has(card2) ||
                  !gameState.players[0].cards.includes(card1) ||
                  !gameState.players[1].cards.includes(card2)
                ) {
                  continue;
                }

                // Play the round
                const selectResult1 = service.selectCard(
                  gameState,
                  player1Id,
                  card1,
                );
                if (!selectResult1.success) continue;
                gameState = selectResult1.gameState;

                const selectResult2 = service.selectCard(
                  gameState,
                  player2Id,
                  card2,
                );
                if (!selectResult2.success) continue;
                gameState = selectResult2.gameState;

                // Track used cards per player
                player1UsedCards.add(card1);
                player2UsedCards.add(card2);

                // Assert - Used cards should not be available for the player who used them
                expect(gameState.players[0].cards).not.toContain(card1);
                expect(gameState.players[1].cards).not.toContain(card2);

                // Advance to next round if not complete
                if (gameState.currentRound < GAME_CONSTANTS.MAX_ROUNDS) {
                  const advanceResult = service.advanceToNextRound(gameState);
                  gameState = advanceResult.gameState;
                }
              }

              // Assert - Each player should not have any cards they previously used
              player1UsedCards.forEach((card) => {
                expect(gameState.players[0].cards).not.toContain(card);
              });
              player2UsedCards.forEach((card) => {
                expect(gameState.players[1].cards).not.toContain(card);
              });
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );

  describe(
    createPropertyTestTag('multiplayer-card-game', 11, 'Winner determination'),
    () => {
      it('should declare player with most points as winner after any complete game', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
            ) => {
              // Arrange - Create a game and play exactly 5 rounds with predetermined cards
              let gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );
              let expectedPlayer1Score = 0;
              let expectedPlayer2Score = 0;

              // Use a simple strategy: play cards in order (1,1), (2,2), (3,3), (4,4), (5,5)
              // This ensures we can complete exactly 5 rounds
              const cardPairs = [
                [1, 2],
                [2, 3],
                [3, 4],
                [4, 5],
                [5, 1],
              ]; // Player1 wins 3, Player2 wins 2

              // Act - Play through all 5 rounds
              for (let i = 0; i < 5; i++) {
                const [card1, card2] = cardPairs[i];

                // Play the round
                const selectResult1 = service.selectCard(
                  gameState,
                  player1Id,
                  card1,
                );
                expect(selectResult1.success).toBe(true);
                gameState = selectResult1.gameState;

                const selectResult2 = service.selectCard(
                  gameState,
                  player2Id,
                  card2,
                );
                expect(selectResult2.success).toBe(true);
                gameState = selectResult2.gameState;

                // Calculate expected scores
                if (card1 > card2) {
                  expectedPlayer1Score += 1;
                } else if (card2 > card1) {
                  expectedPlayer2Score += 1;
                }

                // Advance to next round if not the last round
                if (i < 4) {
                  const advanceResult = service.advanceToNextRound(gameState);
                  gameState = advanceResult.gameState;
                }
              }

              // Complete the game
              const completeResult = service.completeGame(gameState);
              expect(completeResult.success).toBe(true);
              gameState = completeResult.gameState;

              // Determine expected winner
              const winnerResult = service.determineGameWinner(gameState);

              // Assert - Winner should be determined correctly
              if (expectedPlayer1Score > expectedPlayer2Score) {
                expect(winnerResult.winnerId).toBe(player1Id);
                expect(winnerResult.isTie).toBe(false);
              } else if (expectedPlayer2Score > expectedPlayer1Score) {
                expect(winnerResult.winnerId).toBe(player2Id);
                expect(winnerResult.isTie).toBe(false);
              } else {
                // Tie case - no winner, stakes refunded
                expect(winnerResult.winnerId).toBeUndefined();
                expect(winnerResult.isTie).toBe(true);
              }

              // Game should be marked as complete
              expect(gameState.gamePhase).toBe('match_complete');
              expect(service.isGameComplete(gameState)).toBe(true);
            },
          ),
          { numRuns: 100 },
        );
      });

      it('should handle tied games correctly', () => {
        fc.assert(
          fc.property(
            matchIdArb,
            differentUsersArb,
            (
              matchId,
              [player1Id, player2Id, player1Username, player2Username],
            ) => {
              // Arrange - Create a game with tied scores
              const gameState = service.createGame(
                matchId,
                player1Id,
                player2Id,
                player1Username,
                player2Username,
              );

              // Manually set up a tied game scenario
              gameState.players[0].score = 2;
              gameState.players[1].score = 2;
              gameState.currentRound = 6; // Game complete
              gameState.gamePhase = 'match_complete';

              // Set up rounds with some having winners
              gameState.rounds[0].completed = true;
              gameState.rounds[0].winnerId = player1Id;
              gameState.rounds[1].completed = true;
              gameState.rounds[1].winnerId = player2Id;
              gameState.rounds[2].completed = true;
              gameState.rounds[2].winnerId = player1Id;
              gameState.rounds[3].completed = true;
              gameState.rounds[3].winnerId = player2Id;
              gameState.rounds[4].completed = true;
              gameState.rounds[4].winnerId = player2Id; // Last round winner

              // Act
              const result1 = service.determineGameWinner(gameState);
              const result2 = service.determineGameWinner(gameState);

              // Assert - Tied games should have no winner
              expect(result1.winnerId).toBeUndefined();
              expect(result1.isTie).toBe(true);
              expect(result2.winnerId).toBeUndefined();
              expect(result2.isTie).toBe(true);
              
              // Results should be consistent
              expect(result1.winnerId).toBe(result2.winnerId);
              expect(result1.isTie).toBe(result2.isTie);
            },
          ),
          { numRuns: 100 },
        );
      });
    },
  );
});
