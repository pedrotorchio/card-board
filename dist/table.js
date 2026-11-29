'use strict';

const $ = id => document.getElementById(id);
const players = [{ id: 'you', name: 'You', initial: 'Y' }, { id: 'guest', name: 'Guest seat', initial: 'G' }];
const playerName = id => players.find(player => player.id === id).name;
const suits = ['♠', '♥', '♣', '♦'];
const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const suitNames = ['spades', 'hearts', 'clubs', 'diamonds'];
const storageKey = 'open-deck-v1';
const seatKey = 'open-deck-seat';
const columns = 'ABCDEF';
const rows = 4;
const tapInterval = 350;
let state;
let active = 'you';
let history = [];
let drag = null;
let selection = [];
let suppressClick = false;
let lastTouchTap = null;
const flipTouches = new Set();

function shuffled(cards) {
  const result = [...cards];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function makeCard(rank, suit) {
  return { id: crypto.randomUUID(), rank, suit, up: false };
}

function makeDeck() {
  return suits.flatMap(suit => ranks.map(rank => makeCard(rank, suit)));
}

function newState() {
  const deck = shuffled(makeDeck());
  return {
    piles: [{ id: 'deck', x: 42, y: 38, cards: deck }],
    hands: { you: [], guest: [] }, loose: [], activity: ['Table opened.']
  };
}

try {
  state = JSON.parse(localStorage.getItem(storageKey));
  if (localStorage.getItem(seatKey) === 'guest') active = 'guest';
} catch {}
state ??= newState();
state.piles = state.piles.filter(pile => pile.cards.length).map(({ id, cards, x, y }, index) => ({
  id, cards, x: x ?? 42 + (index % 4) * 12, y: y ?? 38 + Math.floor(index / 4) * 15
}));

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    localStorage.setItem(seatKey, active);
  } catch {}
}

function announce(message) { $('status').textContent = message; }

function change(message, mutate) {
  history.push(structuredClone(state));
  if (history.length > 25) history.shift();
  mutate();
  state.activity = [message, ...state.activity].slice(0, 12);
  save();
  render();
  announce(message);
}

function otherSeat() { return active === 'you' ? 'guest' : 'you'; }
function cardCount(count) { return count + (count === 1 ? ' card' : ' cards'); }

function cardFace(card, visible) {
  if (!visible) return '<span class="symbol" aria-hidden="true">✦</span>';
  const rank = card.rank;
  const suit = card.suit;
  const corner = '<span>' + rank + '</span><span>' + suit + '</span>';
  return '<span class="corner" aria-hidden="true">' + corner + '</span><span class="symbol" aria-hidden="true">' + suit + '</span><span class="corner end" aria-hidden="true">' + corner + '</span>';
}

function cardStyle(card, visible) {
  if (!visible) return 'card back';
  return 'card' + (['♥', '♦'].includes(card.suit) ? ' red' : '');
}

function cardName(card, visible) {
  if (!visible) return 'Face-down card';
  if (card.rank === '★') return 'Joker';
  return card.rank + ' of ' + suitNames[suits.indexOf(card.suit)];
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function cellName({ x, y }) {
  const column = clamp(Math.floor((x - 10) / 80 * columns.length), 0, columns.length - 1);
  const row = clamp(Math.floor((y - 16) / 64 * rows), 0, rows - 1);
  return columns[column] + (row + 1);
}

function renderCard(card, location, index = 0, handSize = 0) {
  const inHand = location === 'hand';
  const visible = inHand || card.up;
  const element = document.createElement('div');
  element.className = cardStyle(card, visible) + (location === 'felt' ? ' loose-card' : '');
  element.dataset.cardId = card.id;
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', cardName(card, visible));
  element.innerHTML = cardFace(card, visible);
  if (inHand) {
    const fan = clamp((index - (handSize - 1) / 2) * 3, -10, 10);
    element.style.setProperty('--fan', fan + 'deg');
    element.style.setProperty('--dip', Math.abs(fan) * .75 + 'px');
  } else if (location === 'felt') {
    element.style.left = card.x + '%';
    element.style.top = card.y + '%';
    element.style.setProperty('--tilt', (index % 3 - 1) * 3 + 'deg');
  }
  return element;
}

function renderPile(pile) {
  const element = document.createElement('div');
  const top = renderCard(pile.cards[0], 'pile');
  top.classList.toggle('stack', pile.cards.length > 1);
  element.className = 'pile';
  element.dataset.pileId = pile.id;
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Pile ' + cellName(pile) + ', ' + cardCount(pile.cards.length));
  element.style.left = pile.x + '%';
  element.style.top = pile.y + '%';
  const label = document.createElement('span');
  label.className = 'pile-label';
  label.textContent = cellName(pile) + ' · ' + pile.cards.length;
  label.title = 'Drag this label to move the whole pile';
  element.append(top, label);
  return element;
}

function renderOtherHand(count) {
  const fan = $('north-hand');
  const visibleCount = Math.min(count, 6);
  const backs = Array.from({ length: visibleCount }, (_, index) => {
    const back = document.createElement('span');
    const angle = (index - (visibleCount - 1) / 2) * 9;
    back.className = 'card back';
    back.style.setProperty('--fan-angle', angle + 'deg');
    back.style.setProperty('--fan-dip', Math.abs(angle) * 0.2 + 'px');
    back.innerHTML = cardFace(null, false);
    return back;
  });
  fan.replaceChildren(...backs);
  fan.hidden = visibleCount === 0;
}

function render() {
  const hand = state.hands[active];
  const other = otherSeat();
  for (const [position, player] of [['south', active], ['north', other]]) {
    const seat = players.find(item => item.id === player);
    const count = cardCount(state.hands[player].length);
    $(position).innerHTML = '<span class="avatar" aria-hidden="true">' + seat.initial + '</span>' + seat.name + '<small>' + count + '</small>';
    $(position).setAttribute('aria-label', seat.name + ', ' + count + '. Switch seats');
  }
  renderOtherHand(state.hands[other].length);
  $('piles').replaceChildren(...state.piles.map(renderPile));
  $('loose').replaceChildren(...state.loose.map((card, index) => renderCard(card, 'felt', index)));
  const handCards = $('hand-cards');
  const scroll = handCards.scrollLeft;
  handCards.replaceChildren(...hand.map((card, index) => renderCard(card, 'hand', index, hand.length)));
  handCards.scrollLeft = scroll;
  if (!hand.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-hand';
    empty.textContent = 'Drop cards here';
    handCards.append(empty);
  }
  $('undo').disabled = !history.length;
}

function renderGrid() {
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns.length; column++) {
      const cell = document.createElement('span');
      cell.textContent = columns[column] + (row + 1);
      $('grid').append(cell);
    }
  }
}

function switchSeat() {
  clearSelection();
  active = otherSeat();
  save();
  render();
  announce('Switched to ' + playerName(active));
}

$('north').onclick = $('south').onclick = switchSeat;
$('help').onclick = () => $('dialog').showModal();
$('reset').onclick = () => $('reset-dialog').showModal();
$('reset-dialog').addEventListener('submit', event => {
  if (event.submitter?.value !== 'reset') return;
  if (drag) finishDrag({ pointerId: drag.id }, true);
  clearSelection();
  lastTouchTap = null;
  state = newState();
  active = 'you';
  history = [];
  save();
  render();
  announce('Game reset. The full deck is on the table.');
});
$('undo').onclick = () => {
  if (!history.length) return;
  clearSelection();
  state = history.pop();
  save();
  render();
  announce('Last action undone');
};

function tablePoint(clientX, clientY) {
  const board = $('board').getBoundingClientRect();
  const room = $('room').getBoundingClientRect();
  const width = parseFloat(getComputedStyle($('grid')).getPropertyValue('--drop-margin'));
  return {
    x: clamp((clientX - board.left) / board.width * 100, Math.max(10, (room.left + width - board.left) / board.width * 100), Math.min(90, (room.right - width - board.left) / board.width * 100)),
    y: clamp((clientY - board.top) / board.height * 100, 16, 79)
  };
}

function selectionDropPoint(clientX, clientY, card) {
  const board = $('board');
  const bounds = board.getBoundingClientRect();
  const room = $('room').getBoundingClientRect();
  const handTop = $('hand').getBoundingClientRect().top;
  const left = bounds.left + board.clientLeft;
  const top = bounds.top + board.clientTop;
  const halfWidth = card.offsetWidth / 2;
  const halfHeight = card.offsetHeight / 2;
  const x = clamp(clientX, Math.max(left, room.left) + halfWidth,
    Math.min(left + board.clientWidth, room.right) - halfWidth);
  const y = clamp(clientY, Math.max(top, room.top) + halfHeight,
    Math.min(top + board.clientHeight, handTop - 6) - halfHeight);
  return {
    x: (x - left) / board.clientWidth * 100,
    y: (y - top) / board.clientHeight * 100
  };
}

function dropTarget(node) {
  const cancel = node?.closest('#cancel-drag');
  if (cancel) return { element: cancel, kind: 'cancel' };
  const shuffler = node?.closest('#shuffler');
  if (shuffler) return { element: shuffler, kind: 'shuffle' };
  const hand = node?.closest('#hand');
  if (hand) return { element: hand, kind: 'hand', card: node.closest('[data-card-id]')?.dataset.cardId };
  const seat = node?.closest('#north-player');
  if (seat) return { element: seat, kind: 'guest' };
  const pile = node?.closest('[data-pile-id]');
  if (pile) return { element: pile, kind: 'pile', id: pile.dataset.pileId };
  const card = node?.closest('#loose [data-card-id]');
  if (card) return { element: card, kind: 'card', id: card.dataset.cardId };
  const felt = node?.closest('#board');
  if (felt) return { element: felt, kind: 'felt' };
}

function removeSources(sources, ids) {
  state.hands[active] = state.hands[active].filter(card => !ids.has(card.id));
  state.loose = state.loose.filter(card => !ids.has(card.id));
  for (const pile of new Set(sources.map(source => source.pile).filter(Boolean))) {
    pile.cards = pile.cards.filter(card => !ids.has(card.id));
  }
}

function pileSources(pile) {
  return [...pile.cards].reverse().map(card => ({ card, pile, inHand: false }));
}

function selectPile(pile, showReverse = false) {
  const pileElement = [...$('piles').querySelectorAll('.pile')].find(item => item.dataset.pileId === pile.id);
  const element = pileElement.querySelector('.card');
  element.classList.add('selected');
  showReverse = showReverse && pile.cards.length > 1;
  selection = [{ element, cards: pileSources(pile), showReverse }];
  if (!showReverse) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'reverse-order';
  button.classList.toggle('on-left', pile.x > 50);
  button.textContent = 'Reverse order';
  button.onclick = () => {
    const focused = document.activeElement === button;
    change('Pile order reversed.', () => { pile.cards.reverse(); });
    selectPile(pile, true);
    if (focused) selection[0].element.parentElement.querySelector('.reverse-order').focus();
  };
  pileElement.append(button);
}

function replaceSourcesWithPile(sources, cards, point, message, showReverse) {
  const pile = { id: crypto.randomUUID(), ...point, cards };
  change(message, () => {
    removeSources(sources, new Set(cards.map(card => card.id)));
    state.piles = state.piles.filter(item => item.cards.length);
    state.piles.push(pile);
  });
  selectPile(pile, showReverse);
}

function cardsForPile(sources, faceDown = false) {
  return sources.map(({ card, inHand }) => ({
    id: card.id, rank: card.rank, suit: card.suit, up: !faceDown && !inHand && card.up
  }));
}

function stackSelection(point, reverse, showReverse) {
  const sources = selection.flatMap(object => object.cards);
  const cards = cardsForPile(sources);
  if (!reverse) cards.reverse();
  replaceSourcesWithPile(sources, cards, point, cardCount(cards.length) + ' stacked and selected.', showReverse);
}

function shuffleSources(sources, cardElement, showReverse) {
  if (sources.length < 2) {
    announce('Drop at least two cards to shuffle.');
    return;
  }
  const machine = $('shuffler').getBoundingClientRect();
  const point = selectionDropPoint(machine.left + machine.width / 2,
    machine.bottom + cardElement.offsetHeight / 2 + 8, cardElement);
  const cards = shuffled(cardsForPile(sources, true));
  clearSelection();
  replaceSourcesWithPile(sources, cards, point, 'Shuffled ' + cardCount(cards.length) + '.', showReverse);
}

function flipCard(card) {
  change('Flipped the card.', () => { card.up = !card.up; });
}

function flipTableCard(card, pile) {
  const selected = pile && selection.find(item => item.cards[0]?.pile === pile);
  flipCard(card);
  if (selected) selectPile(pile, selected.showReverse);
}

function faceUpOnTable({ card, inHand }, flip) {
  const faceUp = !inHand && Boolean(card.up);
  return flip ? !faceUp : faceUp;
}

function moveCards(sources, destination, point, flip) {
  const ids = new Set(sources.map(source => source.card.id));
  const single = sources.length === 1 ? sources[0] : null;
  const pile = state.piles.find(item => item.id === destination.id);
  const loose = state.loose.find(card => card.id === destination.id);
  if (single && (loose?.id === single.card.id || (pile && pile === single.pile))) {
    if (flip) flipCard(single.card);
    return;
  }

  const recipient = destination.kind === 'hand' ? active : destination.kind === 'guest' ? otherSeat() : null;
  const hand = state.hands[active];
  const targetIndex = hand.findIndex(card => card.id === destination.card);
  if (recipient === active && sources.every(source => source.inHand) && (ids.has(destination.card) || (single && targetIndex < 0))) return;
  const cards = sources.map(source => ({
    id: source.card.id, rank: source.card.rank, suit: source.card.suit,
    up: recipient ? true : faceUpOnTable(source, flip)
  }));
  // Selections are bottom-first. Turning a stack over makes its bottom card the new top.
  const stack = flip ? cards : [...cards].reverse();
  change(recipient ? 'Moved ' + cardCount(cards.length) + ' to ' + playerName(recipient) + '.' : 'Placed ' + cardCount(cards.length) + ' on the table.', () => {
    removeSources(sources, ids);

    if (recipient) {
      const targetHand = state.hands[recipient];
      let insertAt = targetHand.length;
      if (recipient === active && targetIndex >= 0 && !ids.has(destination.card)) {
        insertAt = single?.inHand ? targetIndex : targetHand.findIndex(card => card.id === destination.card);
      }
      targetHand.splice(insertAt, 0, ...cards);
    } else if (pile) {
      pile.cards.unshift(...stack);
    } else if (loose && !ids.has(loose.id)) {
      const { x, y, ...bottom } = loose;
      state.loose = state.loose.filter(card => card !== loose);
      state.piles.push({ id: crypto.randomUUID(), x, y, cards: [...stack, bottom] });
    } else if (single) {
      state.loose.push({ ...cards[0], ...point });
    } else {
      state.piles.push({ id: crypto.randomUUID(), ...point, cards: stack });
    }
    state.piles = state.piles.filter(item => item.cards.length);
  });
}

function tableObjects() {
  const objects = new Map();
  for (const card of state.loose) objects.set(card.id, { cards: [{ card, inHand: false }] });
  for (const card of state.hands[active]) objects.set(card.id, { cards: [{ card, inHand: true }] });
  for (const pile of state.piles) {
    objects.set(pile.cards[0].id, { cards: pileSources(pile) });
  }
  return [...document.querySelectorAll('#piles .card, #loose .card, #hand-cards .card')].map(element => ({
    element, ...objects.get(element.dataset.cardId)
  }));
}

function clearSelection() {
  for (const { element, showReverse } of selection) {
    element.classList.remove('selected');
    if (showReverse) element.parentElement?.querySelector('.reverse-order')?.remove();
  }
  selection = [];
}

function selectionBounds(x, y, endX, endY) {
  return { left: Math.min(x, endX), top: Math.min(y, endY), right: Math.max(x, endX), bottom: Math.max(y, endY) };
}

function updateMarquee(endX, endY, flip) {
  const { left, top, right, bottom } = selectionBounds(drag.x, drag.y, endX, endY);
  const room = $('room').getBoundingClientRect();
  Object.assign(drag.ghost.style, {
    left: left - room.left + 'px', top: top - room.top + 'px',
    width: right - left + 'px', height: bottom - top + 'px'
  });
  drag.ghost.classList.toggle('reverse', flip);
  const hand = $('hand-cards').getBoundingClientRect();
  const inside = drag.objects.flatMap(object => {
    const rect = object.element.getBoundingClientRect();
    const clip = object.cards[0].inHand ? hand : room;
    const visible = {
      left: Math.max(rect.left, clip.left),
      top: Math.max(rect.top, clip.top),
      right: Math.min(rect.right, clip.right),
      bottom: Math.min(rect.bottom, clip.bottom)
    };
    if (Math.max(left, visible.left) >= Math.min(right, visible.right) ||
        Math.max(top, visible.top) >= Math.min(bottom, visible.bottom)) return [];

    // Order by when the expanding rectangle first touches the visible card.
    const x = clamp(drag.x, visible.left, visible.right);
    const y = clamp(drag.y, visible.top, visible.bottom);
    const order = Math.max(Math.abs(x - drag.x) / (right - left || 1), Math.abs(y - drag.y) / (bottom - top || 1));
    return [{ object, order }];
  });
  const included = new Set(inside.map(item => item.object));
  drag.entered = drag.entered.filter(object => included.has(object));
  const previous = new Set(drag.entered);
  drag.entered.push(...inside.sort((a, b) => a.order - b.order).map(item => item.object).filter(object => !previous.has(object)));
  for (const object of drag.objects) object.element.classList.toggle('selected', included.has(object));
  selection = drag.entered;
}

function updateGhost(flip) {
  if (drag.marquee) {
    updateMarquee(drag.endX, drag.endY, flip);
    return;
  }
  const source = flip ? drag.sources[0] : drag.sources.at(-1);
  const { card } = source;
  const visible = faceUpOnTable(source, flip);
  drag.ghost.className = cardStyle(card, visible) + ' drag-ghost';
  drag.ghost.classList.toggle('stack-ghost', drag.sources.length > 1);
  drag.ghost.innerHTML = cardFace(card, visible);
  if (drag.sources.length > 1) {
    const count = document.createElement('span');
    count.className = 'drag-count';
    count.textContent = drag.sources.length;
    drag.ghost.append(count);
  }
}

$('room').addEventListener('pointerdown', event => {
  if (event.target.closest('.reverse-order')) {
    lastTouchTap = null;
    return;
  }
  if (event.pointerType === 'touch' && !event.isPrimary && drag && $('board').contains(event.target)) {
    flipTouches.add(event.pointerId);
    if (drag.ghost) updateGhost(true);
    return;
  }
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const object = event.target.closest('[data-card-id], [data-pile-id]');
  const firstTap = lastTouchTap;
  lastTouchTap = null;
  const touch = event.pointerType === 'touch';
  const origin = { id: event.pointerId, x: event.clientX, y: event.clientY, touch, startedAt: event.timeStamp };
  if (!object) {
    if (!event.target.closest('#board, #hand-cards') || event.target.closest('button, #north-player, #shuffler')) return;
    clearSelection();
    drag = { ...origin, marquee: true, objects: tableObjects(), entered: [] };
    return;
  }
  const pileElement = object.closest('[data-pile-id]');
  const cardElement = pileElement?.querySelector('.card') ?? object;
  const pile = state.piles.find(item => item.id === pileElement?.dataset.pileId);
  const inHand = object.closest('#hand') !== null;
  const card = pile?.cards[0] ?? (inHand ? state.hands[active] : state.loose).find(item => item.id === object.dataset.cardId);
  if (!card) return;
  const tappedCard = { card, pile, inHand };
  const touchFlip = touch && firstTap?.card === card && event.timeStamp - firstTap.time <= tapInterval;
  const selected = selection.some(item => item.element === cardElement);
  const pileHandle = pile && event.target.closest('.pile-label');
  if (!selected) clearSelection();
  const sourceElements = selected ? selection.map(item => item.element) : !pile || pileHandle ? [cardElement] : [];
  drag = { ...origin, touchFlip, tappedCard,
    sources: selected ? selection.flatMap(item => item.cards) : pileHandle ? pileSources(pile) : [tappedCard],
    sourceElements };
});

function shouldFlip(altKey) {
  return drag.touchFlip || Boolean(altKey) || flipTouches.size > 0;
}

for (const type of ['selectstart', 'dragstart']) {
  document.addEventListener(type, event => event.preventDefault(), true);
}
document.addEventListener('contextmenu', event => {
  if (drag || event.target.closest('#board, #hand-cards')) event.preventDefault();
});

document.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
  event.preventDefault();
  if (!drag.ghost) {
    drag.ghost = document.createElement('div');
    drag.ghost.setAttribute('aria-hidden', 'true');
    drag.ghost.className = drag.marquee ? 'selection-area' : 'drag-ghost';
    $('room').append(drag.ghost);
    $('cancel-drag').hidden = false;
    if (!drag.marquee) {
      $('room').classList.add('dragging');
      for (const element of drag.sourceElements) element.classList.add('drag-source');
    }
  }
  drag.endX = event.clientX;
  drag.endY = event.clientY;
  updateGhost(shouldFlip(event.altKey));
  drag.target?.classList.remove('drop-target');
  const target = dropTarget(document.elementFromPoint(event.clientX, event.clientY));
  const cardTotal = drag.marquee
    ? selection.reduce((count, item) => count + item.cards.length, 0)
    : drag.sources.length;
  if (target?.kind === 'shuffle') {
    drag.target = cardTotal > 1 ? target.element : null;
  } else {
    drag.target = target && (drag.marquee ? target.kind === 'cancel' : target.kind !== 'felt') ? target.element : null;
  }
  drag.target?.classList.add('drop-target');
  if (drag.marquee) return;
  const room = $('room').getBoundingClientRect();
  drag.ghost.style.left = event.clientX - room.left + 'px';
  drag.ghost.style.top = event.clientY - room.top + 'px';
});

function finishDrag(event, cancelled) {
  if (flipTouches.delete(event.pointerId) && drag?.ghost) updateGhost(shouldFlip(event.altKey));
  if (event.pointerId !== drag?.id) return;
  const current = drag;
  const flip = shouldFlip(event.altKey);
  const target = current.ghost && !cancelled
    ? dropTarget(document.elementFromPoint(event.clientX, event.clientY))
    : null;
  const releasedOnCancel = target?.kind === 'cancel';
  flipTouches.clear();
  if (current.marquee && current.ghost && !cancelled && !releasedOnCancel) {
    updateMarquee(event.clientX, event.clientY, flip);
  }
  drag = null;
  if (!current.ghost) {
    const tapped = current.tappedCard;
    if (cancelled || !current.touch || !tapped || event.timeStamp - current.startedAt > tapInterval ||
        Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 7) return;
    if (current.touchFlip) {
      if (!tapped.inHand) flipTableCard(tapped.card, tapped.pile);
    } else {
      lastTouchTap = { card: tapped.card, time: event.timeStamp };
    }
    return;
  }
  current.ghost.remove();
  for (const element of current.sourceElements ?? []) element.classList.remove('drag-source');
  current.target?.classList.remove('drop-target');
  $('cancel-drag').hidden = true;
  $('room').classList.remove('dragging');
  if (cancelled) {
    if (current.marquee) clearSelection();
    return;
  }
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (releasedOnCancel) {
    if (current.marquee) clearSelection();
    announce('Drag cancelled.');
    return;
  }
  if (target?.kind === 'shuffle') {
    const sources = current.marquee ? selection.flatMap(item => item.cards) : current.sources;
    const cardElement = current.marquee ? selection[0]?.element : current.sourceElements[0];
    shuffleSources(sources, cardElement, current.touch);
    return;
  }
  if (current.marquee) {
    if (selection.length === 1) {
      const { pile } = selection[0].cards[0];
      if (pile && flip && pile.cards.length > 1) {
        change('Pile order reversed.', () => { pile.cards.reverse(); });
      }
      if (pile) selectPile(pile, current.touch);
    } else if (selection.length > 1) {
      stackSelection(selectionDropPoint(event.clientX, event.clientY, selection[0].element), flip, current.touch);
    }
    return;
  }
  if (!target) return;
  clearSelection();
  moveCards(current.sources, target, tablePoint(event.clientX, event.clientY), flip);
}

document.addEventListener('pointerup', event => finishDrag(event, false));
document.addEventListener('pointercancel', event => finishDrag(event, true));
document.addEventListener('click', event => {
  if (suppressClick) {
    event.stopImmediatePropagation();
    event.preventDefault();
    return;
  }
  if (!event.altKey) return;
  const element = event.target.closest('#board [data-card-id]');
  if (!element) return;
  const pileElement = element.closest('[data-pile-id]');
  const pile = state.piles.find(item => item.id === pileElement?.dataset.pileId);
  const card = pile?.cards[0] ?? state.loose.find(item => item.id === element.dataset.cardId);
  if (!card) return;
  event.preventDefault();
  flipTableCard(card, pile);
}, true);
for (const type of ['keydown', 'keyup']) {
  document.addEventListener(type, event => {
    if (event.key === 'Escape' && type === 'keydown' && !drag) clearSelection();
    if (event.key !== 'Alt') return;
    if (!drag) return;
    event.preventDefault();
    if (drag.ghost) updateGhost(shouldFlip(type === 'keydown'));
  });
}
window.addEventListener('blur', () => {
  lastTouchTap = null;
  if (drag) finishDrag({ pointerId: drag.id }, true);
});

renderGrid();
save();
render();
