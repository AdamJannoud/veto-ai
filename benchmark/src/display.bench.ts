import type { DisplayCard } from './types';

// Mock display implementation for benchmarking
export class G2DisplaySimulator {
  static readonly MAX_LINES_PER_CARD = 4;
  static readonly MAX_CHARS_PER_LINE = 42;
  static readonly SCREEN_WIDTH = 576;
  static readonly SCREEN_HEIGHT = 288;
  static readonly SAFE_GLYPHS = new Set(['>', '|', '●', '○', '━', '─', '▲', '▼']);
  
  static validateCard(card: DisplayCard): boolean {
    // Check line count
    if (card.lines.length > this.MAX_LINES_PER_CARD) {
      return false;
    }
    
    // Check character limits per line
    for (const line of card.lines) {
      if (line.length > this.MAX_CHARS_PER_LINE) {
        return false;
      }
      
      // Check for unsafe glyphs
      for (const char of line) {
        if (!this.isSafeGlyph(char) && !this.isASCII(char)) {
          return false;
        }
      }
    }
    
    // Check text color range
    if (card.textColor < 0 || card.textColor > 4) {
      return false;
    }
    
    return true;
  }
  
  static isSafeGlyph(char: string): boolean {
    return this.SAFE_GLYPHS.has(char);
  }
  
  static isASCII(char: string): boolean {
    return char.charCodeAt(0) <= 127;
  }
  
  static diffPages(oldCards: DisplayCard[], newCards: DisplayCard[]): number {
    let changes = 0;
    const maxLength = Math.max(oldCards.length, newCards.length);
    
    for (let i = 0; i < maxLength; i++) {
      const oldCard = oldCards[i];
      const newCard = newCards[i];
      
      if (!oldCard && newCard) {
        changes++; // Card added
      } else if (oldCard && !newCard) {
        changes++; // Card removed
      } else if (oldCard && newCard) {
        // Check if cards are different
        if (oldCard.lines.join('|') !== newCard.lines.join('|') ||
            oldCard.textColor !== newCard.textColor ||
            oldCard.isEventCapture !== newCard.isEventCapture) {
          changes++;
        }
      }
    }
    
    return changes;
  }
}

if (process.argv.includes('bench')) {
  const { bench, describe } = await import('vitest');
  describe('G2 Display Invariants Benchmarks', () => {
  const validCard: DisplayCard = {
    lines: ['Welcome to Veto AI', '> Safe: Tap to approve', 'Swipe: View details', '───────'],
    isEventCapture: true,
    textColor: 2
  };
  
  const invalidCard: DisplayCard = {
    lines: ['This line is way too long and exceeds the maximum character limit of 42 characters', 'Short line', 'Another line', 'Fourth line', 'Fifth line - too many!'],
    isEventCapture: false,
    textColor: 5
  };
  
  const oldPage: DisplayCard[] = [
    {
      lines: ['Page 1', 'Content A'],
      isEventCapture: true,
      textColor: 2
    }
  ];
  
  const newPage: DisplayCard[] = [
    {
      lines: ['Page 1', 'Content B'],
      isEventCapture: true,
      textColor: 2
    }
  ];

  bench('Card validation - valid card', () => {
    G2DisplaySimulator.validateCard(validCard);
  });

  bench('Card validation - invalid card', () => {
    G2DisplaySimulator.validateCard(invalidCard);
  });

  bench('Safe glyph detection', () => {
    G2DisplaySimulator.isSafeGlyph('>');
    G2DisplaySimulator.isSafeGlyph('●');
    G2DisplaySimulator.isSafeGlyph('A'); // Should return false
  });

  bench('Page diff computation', () => {
    G2DisplaySimulator.diffPages(oldPage, newPage);
  });
});
}
