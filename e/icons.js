/* Line icons for the event page, and the one a highlight gets from its words
 * ("30+ beers" gets the glass of beer). Used in the browser (window.dayliIcons,
 * by event.js) and by scripts/site/event-pages.mjs when it writes the page. */
(function (root) {
  var PATHS = {
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    ticket: '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
    access: '<circle cx="12" cy="4.5" r="1.8"/><path d="M6 8.5l6 1 6-1M12 9.5v5l-3 6M12 14.5l3 6"/>',
    age: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8M12 8v8"/>',
    beer: '<path d="M6 8h10v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z"/><path d="M16 11h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-2"/><path d="M6 8a3 3 0 0 1 3-4 3 3 0 0 1 5 0 3 3 0 0 1 2 4"/>',
    wine: '<path d="M8 3h8l-1 7a3 3 0 0 1-6 0zM12 13v7M8 21h8"/>',
    tent: '<path d="M2 20L12 4l10 16zM12 4v16M8 20l4-6 4 6"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    food: '<path d="M4 11h16a8 8 0 0 1-16 0zM3 21h18M9 4c0 2 2 2 2 4M13 4c0 2 2 2 2 4"/>',
    family: '<circle cx="8" cy="6" r="2.5"/><circle cx="17" cy="8" r="2"/><path d="M4 21v-6a4 4 0 0 1 8 0v6M14 21v-4a3 3 0 0 1 6 0v4"/>',
    gift: '<rect x="3" y="8" width="18" height="13" rx="1"/><path d="M3 12h18M12 8v13M12 8c-2-4-6-4-6-1.5S9 8 12 8c3 0 6-.5 6-1.5S14 4 12 8"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
    quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
    paw: '<circle cx="7" cy="10" r="1.8"/><circle cx="17" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><path d="M12 13c-3 0-5 3-5 5s2 2 5 2 5 0 5-2-2-5-5-5z"/>',
    car: '<path d="M5 16V11l2-5h10l2 5v5M3 16h18v3H3zM7 19v2M17 19v2"/><circle cx="7.5" cy="13" r=".5"/><circle cx="16.5" cy="13" r=".5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    share: '<path d="M12 3v13M7 8l5-5 5 5M5 13v7h14v-7"/>',
    chev: '<path d="M7 10l5 5 5-5"/>',
    out: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  };

  // First match wins: the more particular words come first.
  var WORDS = [
    ['access', /\b(wheelchair|step[- ]free|accessib|hearing loop|bsl)\w*/i],
    ['beer', /\b(beers?|ales?|brew\w*|cask|lager|ipa|stout|pints?|on tap)\b/i],
    ['wine', /\b(wines?|cocktails?|ciders?|spirits?|gin|prosecco|fizz|drinks?|bar|rum|whisky)\b/i],
    ['food', /\b(food|street food|bbq|barbecue|pizzas?|burgers?|snacks?|eat\w*|dinner|lunch|brunch|cakes?|bakes?|vendors?|kitchen|feast)\b/i],
    ['mic', /\b(comedy|comedians?|stand-?up|laughs?|open mic|speakers?|talks?|poetry|readings?)\b/i],
    ['music', /\b(music|bands?|dj|djs|gigs?|live sets?|acoustic|jazz|choir|singers?|songs?|dancing|dance|disco|karaoke)\b/i],
    ['quiz', /\b(quiz\w*|trivia|games?|bingo|prizes?)\b/i],
    ['family', /\b(famil\w*|kids?|child\w*|all ages|under ?\d+s?)\b/i],
    ['tent', /\b(tents?|covered|marquees?|indoors?|heated|rain or shine|shelter)\b/i],
    ['gift', /\b(glass(es)?|souvenirs?|keepsakes?|gifts?|merch|goody|commemorative|engraved|raffles?|vouchers?)\b/i],
    ['paw', /\b(dogs?|dog-friendly|pets?)\b/i],
    ['car', /\b(parking|car park|cars?|bus|train|station)\b/i],
    ['clock', /\b(all day|hours?|late|till|until|midnight)\b/i],
    ['ticket', /\b(tickets?|entry|free entry|admission)\b/i],
  ];

  function svg(name, size) {
    var s = size || 22;
    return (
      '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (PATHS[name] || PATHS.star) +
      '</svg>'
    );
  }

  /** The icon for a highlight, from its title and then its detail. */
  function iconFor(title, detail) {
    var texts = [String(title || ''), String(detail || '')];
    for (var t = 0; t < texts.length; t++) {
      for (var i = 0; i < WORDS.length; i++) {
        if (WORDS[i][1].test(texts[t])) return WORDS[i][0];
      }
    }
    return 'star';
  }

  var api = { svg: svg, iconFor: iconFor, names: Object.keys(PATHS) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.dayliIcons = api;
})(typeof window !== 'undefined' ? window : this);
