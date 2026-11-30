// Тест правил firestore.rules на эмуляторе Firestore.
// Запуск: firebase emulators:exec --only firestore --project demo-btb "node rules.test.mjs"
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where,
  writeBatch, runTransaction, increment, serverTimestamp, arrayUnion, arrayRemove, Timestamp
} from 'firebase/firestore';

const RULES = process.env.RULES || new URL('../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({ projectId: 'demo-btb', firestore: { rules: readFileSync(RULES, 'utf8') } });

const ADMIN = 'EFNpBBazbpMKa2vyXAAN6bM1QdJ3';
const A = 'alice', B = 'bob', C = 'carol';
const DAY = 864e5, STEP = 2628000000;
const db = uid => env.authenticatedContext(uid).firestore();
const dA = db(A), dB = db(B), dC = db(C), dAdm = db(ADMIN), dAnon = env.unauthenticatedContext().firestore();

let pass = 0, fail = 0;
async function t(name, expectOk, fn) {
  try { await (expectOk ? assertSucceeds(fn()) : assertFails(fn())); pass++; console.log((expectOk ? '✓ можно   ' : '✓ нельзя  ') + name); }
  catch (e) { fail++; console.log('✗ ОШИБКА  ' + name + ' — ожидали ' + (expectOk ? 'разрешено' : 'запрещено') + ': ' + (e.message || e).toString().slice(0, 300)); }
}
async function raw(fn) { let out; await env.withSecurityRulesDisabled(async ctx => { out = await fn(ctx.firestore()); }); return out; }
async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const s = ctx.firestore();
    const u = (id, name, extra) => setDoc(doc(s, 'users', id), Object.assign({ name, username: '@' + name, usernameLower: name, stars: 1000, lastBonus: null }, extra || {}));
    await u(A, 'alice', { lastBonus: Timestamp.fromMillis(Date.now() - 2 * DAY) });
    await u(B, 'bob', { lastBonus: Timestamp.fromMillis(Date.now() - 3600e3) });
    await u(C, 'carol', { premium: true, premiumPlan: 'month', premiumUntil: Date.now() + 10 * DAY, premiumBonusNext: Date.now() - 1000, premiumBonusUntil: Date.now() + 10 * DAY });
    await u(ADMIN, 'bankov');
    await setDoc(doc(s, 'chats', 'alice__bob'), { members: [A, B], membersInfo: { [A]: { name: 'alice' }, [B]: { name: 'bob' } }, unread: { [A]: 0, [B]: 0 } });
    await setDoc(doc(s, 'chats', 'alice__bob', 'messages', 'm1'), { text: 'привет', senderId: A });
    await setDoc(doc(s, 'chats', 'alice__bob', 'messages', 'm2'), { text: 'ку', senderId: B });
    await setDoc(doc(s, 'chats', 'grp'), { kind: 'group', title: 'Группа', members: [A, B], admins: [A], createdBy: A, membersInfo: {}, unread: {} });
    await setDoc(doc(s, 'chats', 'grp', 'messages', 'g1'), { text: 'от боба', senderId: B });
    await setDoc(doc(s, 'chats', 'chan'), { kind: 'channel', title: 'Канал', owner: A, createdBy: A, admins: [A], members: [A, C], linkedGroup: 'disc', membersInfo: {}, unread: {} });
    await setDoc(doc(s, 'chats', 'disc'), { kind: 'group', title: 'Обсуждение', members: [A], admins: [A], createdBy: A, discussionFor: 'chan', membersInfo: {}, unread: {} });
    await setDoc(doc(s, 'chats', 'chan', 'messages', 'p1'), { text: 'пост', senderId: A });
    await setDoc(doc(s, 'chats', 'pubgrp'), { kind: 'group', title: 'Публичная', usernameLower: 'pub', members: [B], admins: [B], createdBy: B, membersInfo: {}, unread: {} });
    await setDoc(doc(s, 'gifts', 'gA'), { from: A, to: A, gift: 'nft_fox', num: 5, price: 400 });
    await setDoc(doc(s, 'gifts', 'gSale'), { from: B, to: B, gift: 'nft_cat', num: 7, price: 150, forSale: true, salePrice: 120 });
    await setDoc(doc(s, 'gifts', 'gRose'), { from: B, to: A, gift: 'rose', price: 25 });
    await setDoc(doc(s, 'stories', 'stB'), { owner: B, kind: 'photo' });
    await setDoc(doc(s, 'media', 'mdB'), { owner: B, n: 1 });
    await setDoc(doc(s, 'stickers', 'skB'), { owner: B, img: 'x' });
  });
}
await seed();

console.log('\n— Профили и звёзды —');
await t('без входа ничего не читается', false, () => getDoc(doc(dAnon, 'users', A)));
await t('читать чужой профиль (для списка контактов)', true, () => getDoc(doc(dA, 'users', B)));
await t('создать свой профиль с ⭐100', true, () => setDoc(doc(db('newbie'), 'users', 'newbie'), { name: 'n', usernameLower: 'newbie', stars: 100, lastBonus: null }));
await t('создать профиль с ⭐99999', false, () => setDoc(doc(db('cheat'), 'users', 'cheat'), { name: 'c', stars: 99999 }));
await t('создать профиль сразу с Premium', false, () => setDoc(doc(db('cheat2'), 'users', 'cheat2'), { name: 'c', stars: 100, premium: true }));
await t('создать профиль с ником @bankov', false, () => setDoc(doc(db('fake'), 'users', 'fake'), { name: 'b', usernameLower: 'bankov', stars: 100 }));
await t('поменять своё имя, о себе, аватар', true, () => updateDoc(doc(dA, 'users', A), { name: 'Алиса', about: 'hi', photo: 'data:x' }));
await t('онлайн-статус и «печатает»', true, () => updateDoc(doc(dA, 'users', A), { lastSeen: serverTimestamp(), typing: null }));
await t('взять ник @bankov', false, () => updateDoc(doc(dA, 'users', A), { usernameLower: 'bankov', username: '@bankov' }));
await t('нарисовать себе ⭐ (+1000)', false, () => updateDoc(doc(dA, 'users', A), { stars: increment(1000) }));
await t('поставить себе ⭐ 999999', false, () => updateDoc(doc(dA, 'users', A), { stars: 999999 }));
await t('выдать себе Premium бесплатно', false, () => updateDoc(doc(dA, 'users', A), { premium: true }));
await t('выдать себе бессрочный Premium за ⭐600', false, () => updateDoc(doc(dA, 'users', A), { stars: increment(-600), premium: true, premiumSince: serverTimestamp() }));
await t('изменить чужое имя', false, () => updateDoc(doc(dA, 'users', B), { name: 'взлом' }));
await t('изменить чужие ⭐', false, () => updateDoc(doc(dA, 'users', B), { stars: increment(-500) }));
await t('ежедневный бонус +50 (прошло >20 ч)', true, () => updateDoc(doc(dA, 'users', A), { stars: increment(50), lastBonus: serverTimestamp() }));
await t('ежедневный бонус второй раз подряд', false, () => updateDoc(doc(dA, 'users', A), { stars: increment(50), lastBonus: serverTimestamp() }));
await t('бонус раньше 20 ч', false, () => updateDoc(doc(dB, 'users', B), { stars: increment(50), lastBonus: serverTimestamp() }));
await t('«бонус» +500', false, () => updateDoc(doc(dA, 'users', A), { stars: increment(500), lastBonus: serverTimestamp() }));
await t('бонус со своей датой вместо серверной', false, () => updateDoc(doc(dB, 'users', B), { stars: increment(50), lastBonus: Timestamp.fromMillis(Date.now() - 3 * DAY) }));
{
  const now = Date.now();
  await t('купить Premium «Месяц» за ⭐600', true, () => updateDoc(doc(dB, 'users', B), { stars: 400, premium: true, premiumPlan: 'month', premiumUntil: now + 30 * DAY, premiumBonusNext: now, premiumBonusUntil: now + 30 * DAY }));
  await t('Premium на год по цене недели', false, () => updateDoc(doc(dA, 'users', A), { stars: increment(-200), premium: true, premiumPlan: 'week', premiumUntil: now + 365 * DAY }));
}
{
  const c = await raw(async s => (await getDoc(doc(s, 'users', C))).data());
  await t('бонус Premium за прошедший месяц (+300)', true, () => updateDoc(doc(dC, 'users', C), { stars: c.stars + 300, premiumBonusNext: c.premiumBonusNext + STEP }));
  await t('бонус Premium ещё раз (срок не наступил)', false, () => updateDoc(doc(dC, 'users', C), { stars: c.stars + 600, premiumBonusNext: c.premiumBonusNext + 2 * STEP }));
}
await t('выключить свой истёкший Premium', true, () => updateDoc(doc(dC, 'users', C), { premium: false }));
await t('просто потратить свои ⭐ (−10)', true, () => updateDoc(doc(dA, 'users', A), { stars: increment(-10) }));
await t('админ @Bankov добавляет ⭐ другому', true, () => updateDoc(doc(dAdm, 'users', B), { stars: increment(100), badge: 'vip' }));

console.log('\n— Подарки и NFT —');
await seed();
{
  const b = writeBatch(dA), r = doc(collection(dA, 'gifts'));
  b.update(doc(dA, 'users', A), { stars: increment(-25), lastPurchase: r.id });
  b.set(r, { from: A, to: B, gift: 'rose', price: 25, createdAt: serverTimestamp() });
  await t('подарить розу за ⭐25 (оплата в той же пачке)', true, () => b.commit());
}
await t('подарок без оплаты', false, () => setDoc(doc(collection(dA, 'gifts')), { from: A, to: B, gift: 'diamond', price: 500 }));
{
  const b = writeBatch(dA), r = doc(collection(dA, 'gifts'));
  b.update(doc(dA, 'users', A), { stars: increment(-1), lastPurchase: r.id });
  b.set(r, { from: A, to: A, gift: 'diamond', price: 1 });
  await t('бриллиант за ⭐1 (неверная цена)', false, () => b.commit());
}
{
  const b = writeBatch(dA), r1 = doc(collection(dA, 'gifts')), r2 = doc(collection(dA, 'gifts'));
  b.update(doc(dA, 'users', A), { stars: increment(-500), lastPurchase: r1.id });
  b.set(r1, { from: A, to: A, gift: 'diamond', price: 500 });
  b.set(r2, { from: A, to: A, gift: 'diamond', price: 500 });
  await t('два подарка за одну оплату', false, () => b.commit());
}
{
  const b = writeBatch(dA), r = doc(collection(dA, 'gifts'));
  b.update(doc(dA, 'users', A), { stars: increment(-25), lastPurchase: r.id });
  b.set(r, { from: B, to: A, gift: 'rose', price: 25 });
  await t('подарок «от имени» другого', false, () => b.commit());
}
{
  const tid = 'cn_test12345', cn = { n: 'Мой', img: '', c1: '#000', c2: '#fff', pat: 'stars', sup: 3, by: A, byName: 'alice' };
  const b = writeBatch(dA);
  for (let i = 1; i <= 3; i++) b.set(doc(dA, 'gifts', tid + '_' + i), { from: A, to: A, gift: tid, num: i, price: 0, cn, minted: true, forSale: false, createdAt: serverTimestamp() });
  b.update(doc(dA, 'users', A), { stars: increment(-50), lastPurchase: tid });
  await t('выпустить свой NFT тиражом 3 за ⭐50', true, () => b.commit());
  const b2 = writeBatch(dA);
  b2.set(doc(dA, 'gifts', tid + '_9'), { from: A, to: A, gift: tid, num: 9, price: 0, cn: Object.assign({}, cn, { sup: 10 }), minted: true, forSale: false });
  await t('допечатать копию NFT без оплаты', false, () => b2.commit());
  const b3 = writeBatch(dA);
  b3.set(doc(collection(dA, 'gifts')), { from: A, to: A, gift: 'cn_other999', num: 1, price: 0, cn, minted: true, forSale: false });
  b3.update(doc(dA, 'users', A), { stars: increment(-50), lastPurchase: 'cn_other999' });
  await t('NFT со случайным id документа', false, () => b3.commit());
}
await t('выставить свой NFT на продажу', true, () => updateDoc(doc(dA, 'gifts', 'gA'), { forSale: true, salePrice: 300, saleAt: serverTimestamp() }));
await t('выставить чужой NFT', false, () => updateDoc(doc(dA, 'gifts', 'gSale'), { forSale: true, salePrice: 1 }));
await t('снять чужой лот с продажи', false, () => updateDoc(doc(dA, 'gifts', 'gSale'), { forSale: false, salePrice: 0 }));
await t('забрать чужой NFT себе', false, () => updateDoc(doc(dA, 'gifts', 'gSale'), { to: A, from: B, forSale: false, salePrice: 0 }));
await t('забрать лот, заплатив только себе (без продавца)', false, () => runTransaction(dA, async tx => {
  tx.update(doc(dA, 'gifts', 'gSale'), { to: A, from: B, forSale: false, salePrice: 0, lastPrice: 120, boughtAt: serverTimestamp() });
  tx.update(doc(dA, 'users', A), { stars: increment(-120), lastPurchase: 'gSale' });
}));
await t('купить лот, но заплатить продавцу меньше', false, () => runTransaction(dA, async tx => {
  tx.update(doc(dA, 'gifts', 'gSale'), { to: A, from: B, forSale: false, salePrice: 0, lastPrice: 120, boughtAt: serverTimestamp() });
  tx.update(doc(dA, 'users', A), { stars: increment(-120), lastPurchase: 'gSale' });
  tx.update(doc(dA, 'users', B), { stars: increment(1), lastSale: 'gSale' });
}));
await t('начислить продавцу ⭐ без покупки', false, () => updateDoc(doc(dA, 'users', B), { stars: increment(120), lastSale: 'gSale' }));
await t('купить лот на маркете (⭐ продавцу в той же транзакции)', true, () => runTransaction(dA, async tx => {
  const g = await tx.get(doc(dA, 'gifts', 'gSale'));
  if (!g.data().forSale) throw new Error('gone');
  tx.update(doc(dA, 'gifts', 'gSale'), { to: A, from: B, forSale: false, salePrice: 0, lastPrice: 120, boughtAt: serverTimestamp() });
  tx.update(doc(dA, 'users', A), { stars: increment(-120), lastPurchase: 'gSale' });
  tx.update(doc(dA, 'users', B), { stars: increment(120), lastSale: 'gSale' });
}));
{
  const s = await raw(async x => [(await getDoc(doc(x, 'users', A))).data().stars, (await getDoc(doc(x, 'users', B))).data().stars, (await getDoc(doc(x, 'gifts', 'gSale'))).data().to]);
  const ok = s[0] === 805 && s[1] === 1120 && s[2] === A;
  ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ОШИБКА ') + 'после покупки: ⭐ покупателя 1000−25−50 (роза, NFT)→' + s[0] + ', ⭐ продавца 1000→' + s[1] + ', NFT у ' + s[2]);
}
await t('повторно «купить» уже купленный лот', false, () => runTransaction(dC, async tx => {
  tx.update(doc(dC, 'gifts', 'gSale'), { to: C, from: A, forSale: false, salePrice: 0, lastPrice: 120 });
  tx.update(doc(dC, 'users', C), { stars: increment(-120), lastPurchase: 'gSale' });
  tx.update(doc(dC, 'users', A), { stars: increment(120), lastSale: 'gSale' });
}));
await t('отправить свой NFT другу', true, () => updateDoc(doc(dA, 'gifts', 'gA'), { to: C, from: A, forSale: false, salePrice: 0, sentAt: serverTimestamp() }));
{
  const b = writeBatch(dA);
  b.update(doc(dA, 'gifts', 'gRose'), { gift: 'up_rose_rare', num: 77, upgradedFrom: 'rose' });
  b.update(doc(dA, 'users', A), { stars: increment(-50), lastPurchase: 'gRose' });
  await t('улучшить свою розу в NFT за ⭐50', true, () => b.commit());
}
await t('улучшить подарок без оплаты', false, () => updateDoc(doc(dB, 'gifts', 'gSale'), { gift: 'up_rose_myth', num: 1, upgradedFrom: 'rose' }));
await t('удалить чужой подарок', false, () => deleteDoc(doc(dA, 'gifts', 'gA')));
await t('админ дарит NFT бесплатно', true, () => setDoc(doc(collection(dAdm, 'gifts')), { from: ADMIN, to: A, gift: 'nft_galaxy', price: 5000, num: 1 }));

console.log('\n— Чаты и сообщения —');
await seed();
await t('читать свой личный чат', true, () => getDoc(doc(dA, 'chats', 'alice__bob')));
await t('читать чужой личный чат', false, () => getDoc(doc(dC, 'chats', 'alice__bob')));
await t('читать чужие личные сообщения', false, () => getDocs(collection(dC, 'chats', 'alice__bob', 'messages')));
await t('список своих чатов (запрос приложения)', true, () => getDocs(query(collection(dC, 'chats'), where('members', 'array-contains', C))));
await t('список всех чатов целиком', false, () => getDocs(collection(dC, 'chats')));
await t('список публичных каналов (запрос приложения)', true, () => getDocs(query(collection(dB, 'chats'), where('kind', '==', 'channel'))));
await t('проверка «есть ли личный чат» до создания', true, () => getDoc(doc(dA, 'chats', 'alice__carol')));
await t('создать личный чат с собой и другом', true, () => setDoc(doc(dA, 'chats', 'alice__carol'), { members: [A, C], membersInfo: {}, unread: {} }));
await t('создать «личный чат» двух других людей', false, () => setDoc(doc(dA, 'chats', 'bob__carol'), { members: [B, C] }));
await t('создать группу', true, () => setDoc(doc(collection(dB, 'chats')), { kind: 'group', title: 'x', members: [B, A], admins: [B], createdBy: B }));
await t('создать группу «от имени» другого', false, () => setDoc(doc(collection(dB, 'chats')), { kind: 'group', title: 'x', members: [B, A], admins: [A], createdBy: A }));
await t('написать в свой чат', true, () => addDoc(collection(dA, 'chats', 'alice__bob', 'messages'), { text: 'hi', senderId: A, createdAt: serverTimestamp() }));
await t('обновить «последнее сообщение» и счётчики', true, () => updateDoc(doc(dA, 'chats', 'alice__bob'), { lastMessage: { text: 'hi', senderId: A }, updatedAt: serverTimestamp(), ['unread.' + B]: increment(1) }));
await t('отметить прочитанным', true, () => updateDoc(doc(dB, 'chats', 'alice__bob'), { ['unread.' + B]: 0 }));
await t('написать от чужого имени', false, () => addDoc(collection(dA, 'chats', 'alice__bob', 'messages'), { text: 'я боб', senderId: B }));
await t('написать в чужой личный чат', false, () => addDoc(collection(dC, 'chats', 'alice__bob', 'messages'), { text: 'спам', senderId: C }));
await t('изменить своё сообщение', true, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm1'), { text: 'привет!', editedAt: serverTimestamp() }));
await t('изменить чужое сообщение', false, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2'), { text: 'взлом' }));
await t('поставить свою реакцию', true, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2'), { ['reactions.' + A]: '🔥' }));
await t('поставить реакцию за другого', false, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2'), { ['reactions.' + B]: '👎' }));
await t('проголосовать за себя', true, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2'), { ['votes.' + A]: [0] }));
await t('проголосовать за другого', false, () => updateDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2'), { ['votes.' + B]: [1] }));
await t('удалить чужое сообщение в личке', false, () => deleteDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm2')));
await t('удалить своё сообщение', true, () => deleteDoc(doc(dA, 'chats', 'alice__bob', 'messages', 'm1')));
await t('закрепить сообщение в личке', true, () => updateDoc(doc(dB, 'chats', 'alice__bob'), { pinned: { id: 'm2', text: 'ку' } }));
await t('обновить свою карточку в чате (имя)', true, () => updateDoc(doc(dB, 'chats', 'alice__bob'), { ['membersInfo.' + B + '.name']: 'Боб' }));
await t('переписать чужую карточку в чате', false, () => updateDoc(doc(dB, 'chats', 'alice__bob'), { ['membersInfo.' + A + '.name']: 'взлом' }));
await t('добавить себя в чужой личный чат', false, () => updateDoc(doc(dC, 'chats', 'alice__bob'), { members: arrayUnion(C) }));
await t('участник группы меняет название', false, () => updateDoc(doc(dB, 'chats', 'grp'), { title: 'взлом' }));
await t('участник группы назначает себя админом', false, () => updateDoc(doc(dB, 'chats', 'grp'), { admins: arrayUnion(B) }));
await t('участник группы закрепляет', false, () => updateDoc(doc(dB, 'chats', 'grp'), { pinned: { id: 'g1' } }));
await t('владелец группы меняет название и админов', true, () => updateDoc(doc(dA, 'chats', 'grp'), { title: 'Новая', admins: arrayUnion(B) }));
await t('админ группы удаляет чужое сообщение', true, () => deleteDoc(doc(dA, 'chats', 'grp', 'messages', 'g1')));
await t('посторонний читает сообщения закрытой группы', false, () => getDocs(collection(dC, 'chats', 'grp', 'messages')));
await t('выйти из группы', true, () => updateDoc(doc(dB, 'chats', 'grp'), { members: arrayRemove(B), admins: arrayRemove(B) }));
await t('выкинуть другого из группы (не админ)', false, () => updateDoc(doc(dC, 'chats', 'pubgrp'), { members: arrayRemove(B) }));
await t('вступить в группу по @юзернейму', true, () => updateDoc(doc(dA, 'chats', 'pubgrp'), { members: arrayUnion(A), ['membersInfo.' + A]: { name: 'alice' }, ['unread.' + A]: 0, updatedAt: serverTimestamp() }));
await t('вступить в закрытую группу без приглашения', false, () => updateDoc(doc(dC, 'chats', 'grp'), { members: arrayUnion(C) }));
await t('подписаться на канал', true, () => updateDoc(doc(dB, 'chats', 'chan'), { members: arrayUnion(B) }));
await t('подписать на канал другого человека', false, () => updateDoc(doc(dB, 'chats', 'chan'), { members: arrayUnion('zed') }));
await t('читать посты канала', true, () => getDocs(collection(dB, 'chats', 'chan', 'messages')));
await t('админ публикует пост в канале', true, () => addDoc(collection(dA, 'chats', 'chan', 'messages'), { text: 'пост 2', senderId: A }));
await t('подписчик публикует пост в канале', false, () => addDoc(collection(dC, 'chats', 'chan', 'messages'), { text: 'спам', senderId: C }));
await t('подписчик меняет обои канала для всех', false, () => updateDoc(doc(dC, 'chats', 'chan'), { wallpaper: 'neon' }));
await t('подписчик комментирует пост (не состоя в группе-обсуждении)', true, () => addDoc(collection(dC, 'chats', 'disc', 'messages'), { text: 'коммент', senderId: C, postRef: 'p1' }));
await t('не подписчик комментирует пост', false, () => addDoc(collection(db('zed'), 'chats', 'disc', 'messages'), { text: 'спам', senderId: 'zed', postRef: 'p1' }));
await t('подписчик читает комментарии', true, () => getDocs(query(collection(dC, 'chats', 'disc', 'messages'), where('postRef', '==', 'p1'))));
await t('отписаться от канала', true, () => updateDoc(doc(dC, 'chats', 'chan'), { members: arrayRemove(C) }));
await t('удалить чужую группу', false, () => deleteDoc(doc(dB, 'chats', 'grp')));
await t('владелец удаляет свою группу', true, () => deleteDoc(doc(dA, 'chats', 'grp')));
{
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), 'chats', 'disc2'), { kind: 'group', title: 'О2', members: [A], createdBy: B, admins: [B] }));
  const b = writeBatch(dA);
  b.update(doc(dA, 'chats', 'chan'), { linkedGroup: 'disc2' });
  b.update(doc(dA, 'chats', 'disc2'), { discussionFor: 'chan' });
  await t('админ канала привязывает группу-обсуждение', true, () => b.commit());
  await seed();
  await t('участник чужой группы делает её «обсуждением» канала, который её не привязал', false, () => updateDoc(doc(dB, 'chats', 'grp'), { discussionFor: 'chan' }));
}

console.log('\n— Юзернеймы, истории, медиа, стикеры —');
await t('админ канала занимает @юзернейм', true, () => setDoc(doc(dA, 'usernames', 'mychan'), { name: 'mychan', chatId: 'chan', createdBy: A }));
await t('чужой занимает @юзернейм для чужого канала', false, () => setDoc(doc(dB, 'usernames', 'stolen'), { name: 'stolen', chatId: 'chan', createdBy: B }));
await t('удалить чужой @юзернейм', false, () => deleteDoc(doc(dB, 'usernames', 'mychan')));
await t('опубликовать свою историю', true, () => setDoc(doc(collection(dA, 'stories')), { owner: A, kind: 'photo' }));
await t('удалить чужую историю', false, () => deleteDoc(doc(dA, 'stories', 'stB')));
await t('отметить просмотр истории', true, () => setDoc(doc(dA, 'stories', 'stB', 'views', A), { at: serverTimestamp() }));
await t('отметить просмотр за другого', false, () => setDoc(doc(dA, 'stories', 'stB', 'views', C), { at: serverTimestamp() }));
await t('загрузить своё медиа', true, async () => { await setDoc(doc(dA, 'media', 'mdA'), { owner: A, n: 1 }); return setDoc(doc(dA, 'media', 'mdA', 'chunks', 'c0'), { d: 'AAAA' }); });
await t('подменить кусок чужого медиа', false, () => setDoc(doc(dA, 'media', 'mdB', 'chunks', 'c0'), { d: 'BBBB' }));
await t('удалить чужой стикер', false, () => deleteDoc(doc(dA, 'stickers', 'skB')));
await t('сохранить свой стикер', true, () => setDoc(doc(collection(dA, 'stickers')), { owner: A, img: 'x' }));
await t('писать в неизвестную коллекцию', false, () => setDoc(doc(dA, 'hack', 'x'), { a: 1 }));

console.log('\nИтого: ' + pass + ' проверок прошли, ' + fail + ' с ошибкой');
await env.cleanup();
process.exit(fail ? 1 : 0);
