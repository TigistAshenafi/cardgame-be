/* eslint-disable @typescript-eslint/no-unused-vars */
import { Test, TestingModule } from '@nestjs/testing';
import { GameService } from './game.service';
import { SupabaseService } from '../../database/supabase.service';
import { TokensService } from '../tokens/tokens.service';
import { GAME_CONSTANTS } from '../../types';
import * as fc from 'fast-check';

describe('GameService', () => {
  let service: GameService;
  let supabaseService: jest.Mocked<SupabaseService>;
  let tokensService: jest.Mocked<TokensService>;

  beforeEach(async () => {
    const mockSupabaseClient = {
      from: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn(),
    };

    const mockSupabaseService = {
      getClient: jest.fn().mockReturnValue(mockSupabaseClient),
      getAdminClient: jest.fn().mockReturnValue(mockSupabaseClient),
    };

    const mockTokensService = {
      processMatchConclusion: jest.fn().mockResolvedValue({
        commission: 0.5,
        winnings: 9.5,
        transaction: {
          id: 'tx-123',
          userId: 'winner-id',
          type: 'winnings',
          amount: 9.5,
          status: 'completed',
          createdAt: new Date(),
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GameService,
        {
          provide: SupabaseService,
          useValue: mockSupabaseService,
        },
        {
          provide: TokensService,
          useValue: mockTokensService,
        },
      ],
    }).compile();

    service = module.get<GameService>(GameService);
    supabaseService = module.get(SupabaseService);
    tokensService = module.get(TokensService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('Property Tests', () => {
    /**
     * Property 11: Card dealing consistency
     * Feature: multiplayer-card-game, Property 11: Card dealing consistency
     * Validates: Requirements 5.1
     */
    it('should deal exactly 5 unique numbered cards from range 1-5', () => {
      fc.assert(
        fc.property(fc.constant(null), () => {
          // Deal cards
          const cards = service.dealCards();

          // Property: Each player should receive exactly 5 unique numbered cards from the set {1, 2, 3, 4, 5}
          expect(cards).toHaveLength(5);

          // Check all cards are unique
          const uniqueCards = new Set(cards);
          expect(uniqueCards.size).toBe(5);

          // Check all cards are within the valid range
          const [min, max] = GAME_CONSTANTS.CARD_RANGE;
          cards.forEach((card) => {
            expect(card).toBeGreaterThanOrEqual(min);
            expect(card).toBeLessThanOrEqual(max);
          });

          // Check that we have exactly the cards 1, 2, 3, 4, 5
          const expectedCards = Array.from(
            { length: max - min + 1 },
            (_, i) => min + i,
          );
          const sortedCards = [...cards].sort();
          expect(sortedCards).toEqual(expectedCards);
        }),
        { numRuns: 100 },
      );
    });

    /**
     * Property 12: Card selection validation
     * Feature: multiplayer-card-game, Property 12: Card selection validation
     * Validates: Requirements 5.2
     */
    it("should only allow players to select cards that are currently in their hand and haven't been used", () => {
      fc.assert(
        fc.property(
          fc
            .array(fc.integer({ min: 1, max: 5 }), {
              minLength: 1,
              maxLength: 5,
            })
            .map((arr) => [...new Set(arr)]), // unique cards in hand
          fc.integer({ min: 1, max: 5 }), // card to select
          fc.oneof(
            fc.constant('card_selection'),
            fc.constant('revealing_cards'),
            fc.constant('round_complete'),
          ), // game phase
          fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }), // already selected card
          (playerCards, cardToSelect, gamePhase, alreadySelectedCard) => {
            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: playerCards,
                  score: 0,
                  connected: true,
                  selectedCard: alreadySelectedCard,
                },
              ],
              currentRound: 1,
              gamePhase,
              rounds: [],
            };

            const result = service.validateCardSelection(
              gameState,
              'player1',
              cardToSelect,
            );

            // Property: Players should only be able to select cards that are currently in their hand and haven't been used
            const cardInHand = playerCards.includes(cardToSelect);
            const noCardAlreadySelected = alreadySelectedCard === undefined;
            const correctPhase = gamePhase === 'card_selection';

            const shouldBeValid =
              cardInHand && noCardAlreadySelected && correctPhase;

            expect(result).toBe(shouldBeValid);
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Property 13: Simultaneous card reveal
     * Feature: multiplayer-card-game, Property 13: Simultaneous card reveal
     * Validates: Requirements 5.3
     */
    it('should only reveal cards after both players have made their selections', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5 }), // player1 card
          fc.integer({ min: 1, max: 5 }), // player2 card
          fc.boolean(), // player1 has selected
          fc.boolean(), // player2 has selected
          (player1Card, player2Card, player1Selected, player2Selected) => {
            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [1, 2, 3, 4, 5],
                  score: 0,
                  connected: true,
                  selectedCard: player1Selected ? player1Card : undefined,
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [1, 2, 3, 4, 5],
                  score: 0,
                  connected: true,
                  selectedCard: player2Selected ? player2Card : undefined,
                },
              ],
              currentRound: 1,
              gamePhase: 'card_selection' as const,
              rounds: [
                { roundNumber: 1, completed: false, winnerId: undefined },
              ],
            };

            // Property: Cards should only be revealed after both players have made their selections
            const bothSelected = player1Selected && player2Selected;

            if (bothSelected) {
              // If both players selected, revealing should be possible
              expect(() =>
                service.revealCardsAndProcessRound(gameState),
              ).not.toThrow();
            } else {
              // If not both players selected, revealing should throw an error
              expect(() =>
                service.revealCardsAndProcessRound(gameState),
              ).toThrow('Both players must select cards before revealing');
            }
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Property 14: Round scoring accuracy
     * Feature: multiplayer-card-game, Property 14: Round scoring accuracy
     * Validates: Requirements 5.4
     */
    it('should award 1 point to the player with the higher numbered card', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5 }), // player1 card
          fc.integer({ min: 1, max: 5 }), // player2 card
          (player1Card, player2Card) => {
            const initialScore1 = 2;
            const initialScore2 = 1;

            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [1, 2, 3, 4, 5],
                  score: initialScore1,
                  connected: true,
                  selectedCard: player1Card,
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [1, 2, 3, 4, 5],
                  score: initialScore2,
                  connected: true,
                  selectedCard: player2Card,
                },
              ],
              currentRound: 1,
              gamePhase: 'card_selection' as const,
              rounds: [
                { roundNumber: 1, completed: false, winnerId: undefined },
              ],
            };

            service.revealCardsAndProcessRound(gameState);

            // Property: The player with the higher numbered card should receive exactly 1 point
            if (player1Card > player2Card) {
              expect(gameState.players[0].score).toBe(initialScore1 + 1);
              expect(gameState.players[1].score).toBe(initialScore2);
              expect(gameState.rounds[0].winnerId).toBe('player1');
            } else if (player2Card > player1Card) {
              expect(gameState.players[0].score).toBe(initialScore1);
              expect(gameState.players[1].score).toBe(initialScore2 + 1);
              expect(gameState.rounds[0].winnerId).toBe('player2');
            } else {
              // Tie - no points awarded
              expect(gameState.players[0].score).toBe(initialScore1);
              expect(gameState.players[1].score).toBe(initialScore2);
              expect(gameState.rounds[0].winnerId).toBeUndefined();
            }
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Property 15: Card removal after use
     * Feature: multiplayer-card-game, Property 15: Card removal after use
     * Validates: Requirements 5.5
     */
    it("should remove used cards from both players' hands after round completion", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5 }), // player1 card
          fc.integer({ min: 1, max: 5 }), // player2 card
          (player1Card, player2Card) => {
            const initialCards1 = [1, 2, 3, 4, 5];
            const initialCards2 = [1, 2, 3, 4, 5];

            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [...initialCards1],
                  score: 0,
                  connected: true,
                  selectedCard: player1Card,
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [...initialCards2],
                  score: 0,
                  connected: true,
                  selectedCard: player2Card,
                },
              ],
              currentRound: 1,
              gamePhase: 'card_selection' as const,
              rounds: [
                { roundNumber: 1, completed: false, winnerId: undefined },
              ],
            };

            service.revealCardsAndProcessRound(gameState);

            // Property: The cards used in that round should be removed from both players' available cards
            expect(gameState.players[0].cards).not.toContain(player1Card);
            expect(gameState.players[1].cards).not.toContain(player2Card);

            // Verify cards were actually removed (length decreased by 1)
            expect(gameState.players[0].cards).toHaveLength(
              initialCards1.length - 1,
            );
            expect(gameState.players[1].cards).toHaveLength(
              initialCards2.length - 1,
            );

            // Verify selected cards are cleared for next round
            expect(gameState.players[0].selectedCard).toBeUndefined();
            expect(gameState.players[1].selectedCard).toBeUndefined();
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Property 16: Match winner determination
     * Feature: multiplayer-card-game, Property 16: Match winner determination
     * Validates: Requirements 5.6
     */
    it('should declare the player with the most points as winner after 5 rounds', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 5 }), // player1 score
          fc.integer({ min: 0, max: 5 }), // player2 score
          fc.array(
            fc.record({
              player1Card: fc.integer({ min: 1, max: 5 }),
              player2Card: fc.integer({ min: 1, max: 5 }),
            }),
            { minLength: 5, maxLength: 5 },
          ), // 5 rounds of card plays
          (player1Score, player2Score, roundCards) => {
            // Create completed rounds based on the generated card plays
            const rounds = roundCards.map((round, index) => ({
              roundNumber: index + 1,
              player1Card: round.player1Card,
              player2Card: round.player2Card,
              winnerId:
                round.player1Card > round.player2Card
                  ? 'player1'
                  : round.player2Card > round.player1Card
                    ? 'player2'
                    : undefined,
              completed: true,
            }));

            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [],
                  score: player1Score,
                  connected: true,
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [],
                  score: player2Score,
                  connected: true,
                },
              ],
              currentRound: 5,
              gamePhase: 'match_complete' as const,
              rounds,
            };

            const winnerId = service.determineMatchWinner(gameState);

            // Property: For any completed 5-round match, the player with the most points should be declared the winner
            if (player1Score > player2Score) {
              expect(winnerId).toBe('player1');
            } else if (player2Score > player1Score) {
              expect(winnerId).toBe('player2');
            } else {
              // When scores are equal, tiebreaker mechanism should be used
              // Calculate tiebreaker based on sum of card values
              const player1CardSum = rounds.reduce(
                (sum, round) => sum + round.player1Card,
                0,
              );
              const player2CardSum = rounds.reduce(
                (sum, round) => sum + round.player2Card,
                0,
              );

              if (player1CardSum > player2CardSum) {
                expect(winnerId).toBe('player1');
              } else if (player2CardSum > player1CardSum) {
                expect(winnerId).toBe('player2');
              } else {
                // True tie - no winner
                expect(winnerId).toBeUndefined();
              }
            }
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('Unit Tests', () => {
    describe('dealCards', () => {
      it('should return cards 1, 2, 3, 4, 5', () => {
        const cards = service.dealCards();
        expect(cards.sort()).toEqual([1, 2, 3, 4, 5]);
      });
    });

    describe('validateCardSelection', () => {
      it('should return true for valid card selection', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [1, 2, 3, 4, 5],
              score: 0,
              connected: true,
            },
          ],
          currentRound: 1,
          gamePhase: 'card_selection' as const,
          rounds: [],
        };

        const result = service.validateCardSelection(gameState, 'player1', 3);
        expect(result).toBe(true);
      });

      it('should return false for card not in hand', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [1, 2, 4, 5],
              score: 0,
              connected: true,
            },
          ],
          currentRound: 1,
          gamePhase: 'card_selection' as const,
          rounds: [],
        };

        const result = service.validateCardSelection(gameState, 'player1', 3);
        expect(result).toBe(false);
      });

      it('should return false if player already selected a card', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [1, 2, 3, 4, 5],
              score: 0,
              connected: true,
              selectedCard: 2,
            },
          ],
          currentRound: 1,
          gamePhase: 'card_selection' as const,
          rounds: [],
        };

        const result = service.validateCardSelection(gameState, 'player1', 3);
        expect(result).toBe(false);
      });

      it('should return false if not in card selection phase', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [1, 2, 3, 4, 5],
              score: 0,
              connected: true,
            },
          ],
          currentRound: 1,
          gamePhase: 'revealing_cards' as const,
          rounds: [],
        };

        const result = service.validateCardSelection(gameState, 'player1', 3);
        expect(result).toBe(false);
      });

      it('should return false for non-existent player', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [1, 2, 3, 4, 5],
              score: 0,
              connected: true,
            },
          ],
          currentRound: 1,
          gamePhase: 'card_selection' as const,
          rounds: [],
        };

        const result = service.validateCardSelection(gameState, 'player2', 3);
        expect(result).toBe(false);
      });
    });

    describe('determineMatchWinner', () => {
      it('should determine winner based on higher score', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [],
              score: 3,
              connected: true,
            },
            {
              id: 'player2',
              username: 'Player 2',
              cards: [],
              score: 2,
              connected: true,
            },
          ],
          currentRound: 5,
          gamePhase: 'match_complete' as const,
          rounds: [],
        };

        const winnerId = service.determineMatchWinner(gameState);
        expect(winnerId).toBe('player1');
      });

      it('should use tiebreaker when scores are equal', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [],
              score: 2,
              connected: true,
            },
            {
              id: 'player2',
              username: 'Player 2',
              cards: [],
              score: 2,
              connected: true,
            },
          ],
          currentRound: 5,
          gamePhase: 'match_complete' as const,
          rounds: [
            {
              roundNumber: 1,
              player1Card: 5,
              player2Card: 3,
              winnerId: 'player1',
              completed: true,
            },
            {
              roundNumber: 2,
              player1Card: 2,
              player2Card: 4,
              winnerId: 'player2',
              completed: true,
            },
            {
              roundNumber: 3,
              player1Card: 1,
              player2Card: 1,
              winnerId: undefined,
              completed: true,
            },
            {
              roundNumber: 4,
              player1Card: 3,
              player2Card: 5,
              winnerId: 'player2',
              completed: true,
            },
            {
              roundNumber: 5,
              player1Card: 4,
              player2Card: 2,
              winnerId: 'player1',
              completed: true,
            },
          ],
        };

        // Player 1 total: 5+2+1+3+4 = 15
        // Player 2 total: 3+4+1+5+2 = 15
        // This should result in a tie (undefined)
        const winnerId = service.determineMatchWinner(gameState);
        expect(winnerId).toBeUndefined();
      });

      it('should use tiebreaker to determine winner when scores are equal but card sums differ', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [],
              score: 2,
              connected: true,
            },
            {
              id: 'player2',
              username: 'Player 2',
              cards: [],
              score: 2,
              connected: true,
            },
          ],
          currentRound: 5,
          gamePhase: 'match_complete' as const,
          rounds: [
            {
              roundNumber: 1,
              player1Card: 5,
              player2Card: 3,
              winnerId: 'player1',
              completed: true,
            },
            {
              roundNumber: 2,
              player1Card: 2,
              player2Card: 4,
              winnerId: 'player2',
              completed: true,
            },
            {
              roundNumber: 3,
              player1Card: 1,
              player2Card: 1,
              winnerId: undefined,
              completed: true,
            },
            {
              roundNumber: 4,
              player1Card: 3,
              player2Card: 5,
              winnerId: 'player2',
              completed: true,
            },
            {
              roundNumber: 5,
              player1Card: 4,
              player2Card: 1,
              winnerId: 'player1',
              completed: true,
            },
          ],
        };

        // Player 1 total: 5+2+1+3+4 = 15
        // Player 2 total: 3+4+1+5+1 = 14
        // Player 1 should win the tiebreaker
        const winnerId = service.determineMatchWinner(gameState);
        expect(winnerId).toBe('player1');
      });
    });
  });
});
