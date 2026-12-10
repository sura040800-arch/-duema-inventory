/* Lightweight inverted index for inventory search.
   Three-character grams narrow ordinary searches before exact matching. */
(function(){
  'use strict';
  class DuemaSearchIndex {
    constructor() { this.postings = new Map(); }
    static async build(cards, textForCard, onProgress) {
      const index = new DuemaSearchIndex();
      const chunkSize = 300;
      for (let start = 0; start < cards.length; start += chunkSize) {
        const end = Math.min(start + chunkSize, cards.length);
        for (let i = start; i < end; i++) {
          const chars = Array.from(String(textForCard(cards[i]) || ''));
          const grams = new Set();
          for (let j = 0; j <= chars.length - 3; j++) {
            grams.add(chars[j] + chars[j + 1] + chars[j + 2]);
          }
          for (const gram of grams) {
            let list = index.postings.get(gram);
            if (!list) index.postings.set(gram, list = []);
            list.push(i);
          }
        }
        if (onProgress) onProgress(end, cards.length);
        if (end < cards.length) await new Promise(resolve => setTimeout(resolve, 0));
      }
      return index;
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
      const rest = lists.slice(1);
      // Posting lists are appended in card-index order, so binary search avoids
      // allocating a temporary Set for every trigram on every search.
      function containsSorted(list, target) {
        let low = 0;
        let high = list.length - 1;
        while (low <= high) {
          const mid = (low + high) >>> 1;
          const value = list[mid];
          if (value === target) return true;
          if (value < target) low = mid + 1;
          else high = mid - 1;
        }
        return false;
      }
      return smallest.filter(index => rest.every(list => containsSorted(list, index)));
    }
  }
  window.DuemaSearchIndex = DuemaSearchIndex;
})();