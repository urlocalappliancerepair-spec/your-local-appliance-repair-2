// The rating in the achievements section is the source for both review badges.
const homepageRating = document.querySelector('[data-google-rating-source]').textContent.trim();
document.querySelectorAll('[data-google-rating]').forEach(rating => {
  rating.textContent = homepageRating;
});
document.querySelectorAll('.rating-stars').forEach(stars => {
  stars.style.setProperty('--rating-fill', (Number(homepageRating) / 5) * 100 + '%');
});

const brandsViewport = document.querySelector('.brand-viewport');
const brands = brandsViewport.querySelector('.brand-list');
const brandToggle = document.querySelector('.brand-toggle');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const duplicateBrands = brands.cloneNode(true);
duplicateBrands.setAttribute('aria-hidden', 'true');

let userPaused = false;
let hovered = false;
let interactingUntil = 0;
let inView = false;
let frame = 0;
let lastTime = 0;
let position = 0;
let renderedPosition = 0;

function updateCarousel() {
  const enabled = !reducedMotion.matches && brands.offsetWidth > brandsViewport.clientWidth;
  brandToggle.hidden = !enabled;
  if (enabled && !duplicateBrands.isConnected) brandsViewport.append(duplicateBrands);
  if (!enabled) duplicateBrands.remove();
  if (enabled && inView && !frame) frame = requestAnimationFrame(scrollBrands);
}

function scrollBrands(time) {
  const canScroll = duplicateBrands.isConnected && inView;
  if (!canScroll) {
    frame = 0;
    lastTime = 0;
    return;
  }
  const scrollLeft = brandsViewport.scrollLeft;
  if (scrollLeft !== renderedPosition) position = scrollLeft;
  if (!userPaused && !hovered && !brandsViewport.matches(':focus-within') && time >= interactingUntil) {
    // Wrap at the exact start of the second copy, including the gap between sets.
    const repeatAt = duplicateBrands.getBoundingClientRect().left - brands.getBoundingClientRect().left;
    position = (position + Math.min(time - (lastTime || time), 50) * 0.034) % repeatAt;
    brandsViewport.scrollLeft = position;
  }
  renderedPosition = brandsViewport.scrollLeft;
  lastTime = time;
  frame = requestAnimationFrame(scrollBrands);
}

brandToggle.addEventListener('click', () => {
  userPaused = !userPaused;
  brandToggle.textContent = userPaused ? 'Resume scrolling' : 'Pause scrolling';
});
brandsViewport.addEventListener('pointerenter', event => { hovered = event.pointerType === 'mouse'; });
brandsViewport.addEventListener('pointerleave', () => { hovered = false; });
for (const eventName of ['pointerdown', 'pointerup', 'pointercancel', 'wheel']) {
  brandsViewport.addEventListener(eventName, () => {
    interactingUntil = performance.now() + 2500;
  }, { passive: true });
}
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  updateCarousel();
}).observe(brandsViewport);
new ResizeObserver(updateCarousel).observe(brandsViewport);
reducedMotion.addEventListener('change', updateCarousel);
