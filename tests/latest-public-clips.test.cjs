const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../src/lib/firebase.js'), 'utf8');

async function loadLatestReader(getDocs) {
  const context = vm.createContext({});
  const module = new vm.SourceTextModule(source, { context });
  const db = {};
  const firestore = {
    getFirestore: () => db,
    collection: (database, name) => {
      assert.equal(database, db);
      return name;
    },
    query: (...args) => args,
    where: (...args) => ['where', ...args],
    orderBy: (...args) => ['orderBy', ...args],
    limit: count => ['limit', count],
    getDocs
  };
  const dependencies = {
    './firebaseClient': { getClientFirebaseApp: () => ({}) },
    'firebase/auth': { getAuth: () => ({}) },
    'firebase/firestore': firestore
  };
  await module.link(name => {
    const exports = dependencies[name];
    const names = Object.keys(exports);
    if (name === 'firebase/auth') {
      names.push('sendEmailVerification', 'signInWithEmailAndPassword',
        'createUserWithEmailAndPassword', 'sendPasswordResetEmail', 'signOut');
    }
    if (name === 'firebase/firestore') {
      names.push('doc', 'setDoc', 'getDoc', 'updateDoc', 'onSnapshot');
    }
    return new vm.SyntheticModule(names, function () {
      for (const key of names) this.setExport(key, exports[key]);
    }, { context });
  });
  await module.evaluate();
  return module.namespace.getLatestPublicClips;
}

test('Latest asks Firestore for 15 public uploads in descending creation order with no date cutoff', async () => {
  const docs = [
    { id: 'newer', data: () => ({ createdAt: new Date('2025-01-15'), isPublic: true }) },
    { id: 'older', data: () => ({ createdAt: new Date('2024-01-01'), isPublic: true }) }
  ];
  const getLatestPublicClips = await loadLatestReader(async query => {
    assert.deepEqual(query, [
      'clips',
      ['where', 'isPublic', '==', true],
      ['orderBy', 'createdAt', 'desc'],
      ['limit', 15]
    ]);
    return { docs };
  });
  const clips = await getLatestPublicClips();
  assert.deepEqual(Array.from(clips, clip => ({ ...clip })), docs.map(doc => ({ ...doc.data(), id: doc.id })));
});

test('Latest propagates read failures so the feed can offer a retry', async () => {
  const error = new Error('Firestore unavailable');
  const getLatestPublicClips = await loadLatestReader(async () => { throw error; });
  await assert.rejects(getLatestPublicClips(), error);
});
