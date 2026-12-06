/* Lightweight inverted index for inventory search.
   Three-character grams narrow ordinary searches to matching cards before
   the existing exact substring and filter checks run. */
(function(){
  'use strict';
  class DuemaSearchIndex {
    constructor(cards, textForCard) {
      this.cards = cards;
      this.postings = new Map();
      for (let i = 0; i < cards.length; i++) {
        const text = String(textForCard(cards[i]) || '');
        const grams = new Set();
        const chars = Array.from(text);
        for (let j = 0; j <= chars.length - 3; j++) {
          grams.add(chars[j] + chars[j + 1] + chars[j + 2]);
        }
        for (const gram of grams) {
          let list = this.postings.get(gram);
          if (!list) this.postings.set(gram, list = []);
          list.push(i);
        }
      }
    }
    candidates(query) {
      const chars = Array.from(String(query || ''));
      if (chars.length < 3) return null;
      const grams = [...new Set(chars.slice(0, chars.length - 2).map((_, i) =>
        chars[i] + chars[i + 1] + chars[i + 2]))];
      const lists = grams.map(g => this.postings.get(g) || []);
      if (lists.some(list => list.length === 0)) return [];
      lists.sort((a, b) => a.length - b.length);
      const smallest = lists[0];
      const rest = lists.slice(1).map(list => new Set(list));
      return smallest.filter(index => rest.every(set => set.has(index)));
    }
  }
  window.DuemaSearchIndex = DuemaSearchIndex;
})();