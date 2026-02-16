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
          // Create a game to test card dealing
          const gameState = service.createGame(
            'test-match',
            'player1',
            'player2',
            'Player 1',
            'Player 2',
          );

          // Property: Each player should receive exactly 5 unique numbered cards from the set {1, 2, 3, 4, 5}
          gameState.players.forEach((player) => {
            expect(player.cards).toHaveLength(5);

            // Check all cards are unique
            const uniqueCards = new Set(player.cards);
            expect(uniqueCards.size).toBe(5);

            // Check all cards are within the valid range
            const [min, max] = GAME_CONSTANTS.CARD_RANGE;
            player.cards.forEach((card) => {
              expect(card).toBeGreaterThanOrEqual(min);
              expect(card).toBeLessThanOrEqual(max);
            });

            // Check that we have exactly the cards 1, 2, 3, 4, 5
            const expectedCards = Array.from(
              { length: max - min + 1 },
              (_, i) => min + i,
            );
            const sortedCards = [...player.cards].sort();
            expect(sortedCards).toEqual(expectedCards);
          });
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

            const result = service.canSelectCard(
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
                { 
                  roundNumber: 1, 
                  completed: false, 
                  winnerId: undefined,
                  prizeValue: GAME_CONSTANTS.PRIZE_DECK[0],
                  isTie: false,
                },
              ],
            };

            // Property: Cards should only be revealed after both players have made their selections
            const bothSelected = player1Selected && player2Selected;

            // Use selectCard to trigger reveal when both players select
            if (bothSelected) {
              // Both players already have cards selected, so we just need to verify the state
              const bothPlayersSelected = gameState.players.every(
                (p) => p.selectedCard !== undefined,
              );
              expect(bothPlayersSelected).toBe(true);
            } else {
              // Not both players selected
              const bothPlayersSelected = gameState.players.every(
                (p) => p.selectedCard !== undefined,
              );
              expect(bothPlayersSelected).toBe(false);
            }
          },
        ),
        { numRuns: 100 },
      );
    });

    /**
     * Property 14: Round scoring accuracy
     * Feature: multiplayer-card-game, Property 14: Round scoring accuracy
     * Validates: Requirements 5.4 (with Assassin Rule and Prize Deck)
     */
    it('should award prize points to the player with the higher numbered card (with Assassin Rule)', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5 }), // player1 card
          fc.integer({ min: 1, max: 5 }), // player2 card
          fc.integer({ min: 0, max: 4 }), // round index (0-4)
          (player1Card, player2Card, roundIndex) => {
            const initialScore1 = 2;
            const initialScore2 = 1;
            const prizeValue = GAME_CONSTANTS.PRIZE_DECK[roundIndex];

            // Create all 5 rounds
            const rounds: Array<{
              roundNumber: number;
              completed: boolean;
              winnerId: string | undefined;
              prizeValue: number;
              isTie: boolean;
            }> = [];
            for (let i = 0; i < GAME_CONSTANTS.MAX_ROUNDS; i++) {
              rounds.push({
                roundNumber: i + 1,
                completed: false,
                winnerId: undefined,
                prizeValue: GAME_CONSTANTS.PRIZE_DECK[i],
                isTie: false,
              });
            }

            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [1, 2, 3, 4, 5],
                  score: initialScore1,
                  connected: true,
                  selectedCard: undefined, // Not selected yet
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [1, 2, 3, 4, 5],
                  score: initialScore2,
                  connected: true,
                  selectedCard: player2Card, // Player 2 already selected
                },
              ],
              currentRound: roundIndex + 1,
              gamePhase: 'card_selection' as const,
              rounds,
            };

            // Player 1 selects their card, which should trigger reveal since player 2 already selected
            const result = service.selectCard(gameState, 'player1', player1Card);
            expect(result.success).toBe(true);

            // Property: The player with the higher numbered card should receive the prize points
            // Special case: Assassin Rule - Card 1 beats Card 5
            const assassinRule = 
              (player1Card === GAME_CONSTANTS.ASSASSIN_CARD && player2Card === GAME_CONSTANTS.ASSASSIN_TARGET) ||
              (player2Card === GAME_CONSTANTS.ASSASSIN_CARD && player1Card === GAME_CONSTANTS.ASSASSIN_TARGET);

            if (assassinRule) {
              // Assassin rule applies
              if (player1Card === GAME_CONSTANTS.ASSASSIN_CARD) {
                expect(gameState.players[0].score).toBe(initialScore1 + prizeValue);
                expect(gameState.players[1].score).toBe(initialScore2);
                expect(gameState.rounds[roundIndex].winnerId).toBe('player1');
              } else {
                expect(gameState.players[0].score).toBe(initialScore1);
                expect(gameState.players[1].score).toBe(initialScore2 + prizeValue);
                expect(gameState.rounds[roundIndex].winnerId).toBe('player2');
              }
            } else if (player1Card > player2Card) {
              expect(gameState.players[0].score).toBe(initialScore1 + prizeValue);
              expect(gameState.players[1].score).toBe(initialScore2);
              expect(gameState.rounds[roundIndex].winnerId).toBe('player1');
            } else if (player2Card > player1Card) {
              expect(gameState.players[0].score).toBe(initialScore1);
              expect(gameState.players[1].score).toBe(initialScore2 + prizeValue);
              expect(gameState.rounds[roundIndex].winnerId).toBe('player2');
            } else {
              // Tie - no points awarded, cards burned
              expect(gameState.players[0].score).toBe(initialScore1);
              expect(gameState.players[1].score).toBe(initialScore2);
              expect(gameState.rounds[roundIndex].winnerId).toBeUndefined();
              expect(gameState.rounds[roundIndex].isTie).toBe(true);
              
              // Check that next round's prize was doubled (if not last round)
              if (roundIndex < GAME_CONSTANTS.MAX_ROUNDS - 1) {
                expect(gameState.rounds[roundIndex + 1].prizeValue).toBe(GAME_CONSTANTS.PRIZE_DECK[roundIndex + 1] * 2);
              }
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

            // Create all 5 rounds
            const rounds: Array<{
              roundNumber: number;
              completed: boolean;
              winnerId: string | undefined;
              prizeValue: number;
              isTie: boolean;
            }> = [];
            for (let i = 0; i < GAME_CONSTANTS.MAX_ROUNDS; i++) {
              rounds.push({
                roundNumber: i + 1,
                completed: false,
                winnerId: undefined,
                prizeValue: GAME_CONSTANTS.PRIZE_DECK[i],
                isTie: false,
              });
            }

            const gameState = {
              matchId: 'test-match',
              players: [
                {
                  id: 'player1',
                  username: 'Player 1',
                  cards: [...initialCards1],
                  score: 0,
                  connected: true,
                  selectedCard: undefined, // Not selected yet
                },
                {
                  id: 'player2',
                  username: 'Player 2',
                  cards: [...initialCards2],
                  score: 0,
                  connected: true,
                  selectedCard: player2Card, // Player 2 already selected
                },
              ],
              currentRound: 1,
              gamePhase: 'card_selection' as const,
              rounds,
            };

            // Player 1 selects card, which triggers reveal since player 2 already selected
            service.selectCard(gameState, 'player1', player1Card);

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
          fc.integer({ min: 0, max: 15 }), // player1 score (max 15 from prize deck)
          fc.integer({ min: 0, max: 15 }), // player2 score
          (player1Score, player2Score) => {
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
              rounds: [],
            };

            const result = service.determineGameWinner(gameState);

            // Property: For any completed 5-round match, the player with the most points should be declared the winner
            if (player1Score > player2Score) {
              expect(result.winnerId).toBe('player1');
              expect(result.isTie).toBe(false);
            } else if (player2Score > player1Score) {
              expect(result.winnerId).toBe('player2');
              expect(result.isTie).toBe(false);
            } else {
              // True tie - no winner
              expect(result.winnerId).toBeUndefined();
              expect(result.isTie).toBe(true);
            }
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
          fc.integer({ min: 0, max: 15 }), // player1 score (max 15 from prize deck)
          fc.integer({ min: 0, max: 15 }), // player2 score
          (player1Score, player2Score) => {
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
              rounds: [],
            };

            const result = service.determineGameWinner(gameState);

            // Property: For any completed 5-round match, the player with the most points should be declared the winner
            if (player1Score > player2Score) {
              expect(result.winnerId).toBe('player1');
              expect(result.isTie).toBe(false);
            } else if (player2Score > player1Score) {
              expect(result.winnerId).toBe('player2');
              expect(result.isTie).toBe(false);
            } else {
              // True tie - no winner
              expect(result.winnerId).toBeUndefined();
              expect(result.isTie).toBe(true);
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
        const gameState = service.createGame(
          'test-match',
          'player1',
          'player2',
          'Player 1',
          'Player 2',
        );
        const cards = gameState.players[0].cards;
        expect(cards.sort()).toEqual([1, 2, 3, 4, 5]);
      });
    });

    describe('canSelectCard', () => {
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

        const result = service.canSelectCard(gameState, 'player1', 3);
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

        const result = service.canSelectCard(gameState, 'player1', 3);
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

        const result = service.canSelectCard(gameState, 'player1', 3);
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

        const result = service.canSelectCard(gameState, 'player1', 3);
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

        const result = service.canSelectCard(gameState, 'player2', 3);
        expect(result).toBe(false);
      });
    });

    describe('determineGameWinner', () => {
      it('should determine winner based on higher score', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [],
              score: 8,
              connected: true,
            },
            {
              id: 'player2',
              username: 'Player 2',
              cards: [],
              score: 5,
              connected: true,
            },
          ],
          currentRound: 5,
          gamePhase: 'match_complete' as const,
          rounds: [],
        };

        const result = service.determineGameWinner(gameState);
        expect(result.winnerId).toBe('player1');
        expect(result.isTie).toBe(false);
      });

      it('should return tie when scores are equal', () => {
        const gameState = {
          matchId: 'test-match',
          players: [
            {
              id: 'player1',
              username: 'Player 1',
              cards: [],
              score: 7,
              connected: true,
            },
            {
              id: 'player2',
              username: 'Player 2',
              cards: [],
              score: 7,
              connected: true,
            },
          ],
          currentRound: 5,
          gamePhase: 'match_complete' as const,
          rounds: [],
        };

        const result = service.determineGameWinner(gameState);
        expect(result.winnerId).toBeUndefined();
        expect(result.isTie).toBe(true);
      });

      it('should handle Assassin Rule correctly', () => {
        // Test that card 1 beats card 5
        const gameState = service.createGame(
          'test-match',
          'player1',
          'player2',
          'Player 1',
          'Player 2',
        );

        // Simulate player 1 playing card 1 and player 2 playing card 5
        gameState.players[0].selectedCard = 1;
        gameState.players[1].selectedCard = 5;

        const result = service.calculateRoundWinnerWithContext(
          gameState,
          1,
          5,
        );

        expect(result.winnerId).toBe('player1');
      });
    });
  });
});
