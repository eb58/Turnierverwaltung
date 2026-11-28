import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projekt = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
let prozess, basisUrl, tempOrdner;
const testPin = '482917';
const leitung = { cookie: '', csrf: '' };
const gast = { cookie: '', csrf: '' };

const freierPort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(error => error ? reject(error) : resolve(port));
  });
});

// Inhalt aller Turnierdateien (ohne Sperrdateien), um unveränderte Daten zu prüfen.
const turnierDateien = async () => {
  const wurzel = join(tempOrdner, 'turniere'), stand = {};
  for (const eintrag of await readdir(wurzel, { recursive: true, withFileTypes: true })) {
    const pfad = join(eintrag.parentPath ?? eintrag.path, eintrag.name);
    if (eintrag.isFile() && !eintrag.name.startsWith('.')) stand[pfad] = await readFile(pfad, 'utf8');
  }
  return stand;
};

const anfrage = async (action = '', method = 'GET', body, sitzung = leitung, extraHeaders = {}) => {
  const response = await fetch(`${basisUrl}/api.php${action ? `?action=${action}` : ''}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: sitzung.cookie, 'X-CSRF-Token': sitzung.csrf, ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  const cookie = response.headers.get('set-cookie');
  if (cookie) sitzung.cookie = cookie.split(';')[0];
  if (payload.leitung) sitzung.csrf = payload.leitung.csrf;
  return { status: response.status, payload };
};

before(async () => {
  tempOrdner = await mkdtemp(join(tmpdir(), 'turnier-api-test-'));
  execFileSync('php', ['server/pin-einrichten.php', '--stdin'], { cwd: projekt, input: testPin, env: { ...process.env, TURNIER_DATA_FILE: join(tempOrdner, 'turniere.json') }, windowsHide: true });
  const port = await freierPort(); basisUrl = `http://127.0.0.1:${port}`;
  prozess = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', 'client', 'server/router.php'], {
    cwd: projekt,
    env: { ...process.env, TURNIER_DATA_FILE: join(tempOrdner, 'turniere.json') },
    stdio: 'ignore',
    windowsHide: true,
  });
  for (let versuch = 0; versuch < 40; versuch++) {
    try {
      if ((await fetch(`${basisUrl}/api.php`)).ok) {
        await anfrage('leitung');
        assert.equal((await anfrage('anmelden', 'POST', { pin: testPin })).status, 200);
        return;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('PHP-Testserver ist nicht gestartet.');
});

after(async () => {
  if (prozess && !prozess.killed) prozess.kill();
  if (tempOrdner) await rm(tempOrdner, { recursive: true, force: true });
});

test('API speichert Turnier, Ergebnisse, Namen und Sicherungen versionssicher', async () => {
  const teilnehmer = Array.from({ length: 5 }, (_, index) => ({ spieler: [{ name: `A${index + 1}` }, { name: `B${index + 1}` }] }));
  const angelegt = await anfrage('anlegen', 'POST', { titel: 'API-Test', modus: 'jeder-gegen-jeden', gewinnsaetze: 2, satzweise: false, teilnehmer, anzahlTische: 2 });
  assert.equal(angelegt.status, 201);
  assert.equal(angelegt.payload.turnier.teilnehmer[0].name, 'A1 / B1');
  assert.equal(angelegt.payload.turnier.gewinnsaetze, 2);
  assert.equal(angelegt.payload.turnier.satzweise, false);

  const gemeinsamGeaendert = await anfrage(`turnier&turnier=${angelegt.payload.turnier.id}`, 'PUT', {
    version: angelegt.payload.turnier.version, titel: 'API-Test geändert', modus: 'jeder-gegen-jeden',
    gewinnsaetze: 2, satzweise: false, anzahlTische: 3, teilnehmer: angelegt.payload.turnier.teilnehmer,
  });
  assert.equal(gemeinsamGeaendert.status, 200);
  assert.equal(gemeinsamGeaendert.payload.turnier.titel, 'API-Test geändert');
  assert.equal(gemeinsamGeaendert.payload.turnier.anzahlTische, 3);

  const aufBestOfFive = await anfrage(`spielwertung&turnier=${angelegt.payload.turnier.id}`, 'PUT', { version: gemeinsamGeaendert.payload.turnier.version, gewinnsaetze: 3 });
  assert.equal(aufBestOfFive.status, 200);
  assert.equal(aufBestOfFive.payload.turnier.gewinnsaetze, 3);
  const zurueckAufBestOfThree = await anfrage(`spielwertung&turnier=${angelegt.payload.turnier.id}`, 'PUT', { version: aufBestOfFive.payload.turnier.version, gewinnsaetze: 2 });
  assert.equal(zurueckAufBestOfThree.status, 200);

  const vorErgaenzung = zurueckAufBestOfThree.payload.turnier;
  const ergaenztePaare = vorErgaenzung.teilnehmer.map(paar => ({ id: paar.id, spieler: paar.spieler }));
  ergaenztePaare.push({ id: 6, spieler: [{ name: 'A6' }, { name: 'B6' }] });
  const ergaenzt = await anfrage(`teilnehmer&turnier=${vorErgaenzung.id}`, 'PUT', { version: vorErgaenzung.version, teilnehmer: ergaenztePaare });
  assert.equal(ergaenzt.status, 200);
  assert.equal(ergaenzt.payload.turnier.teilnehmer.length, 6);
  assert.equal(ergaenzt.payload.turnier.runden.length, 5);
  const wiederReduziert = await anfrage(`teilnehmer&turnier=${vorErgaenzung.id}`, 'PUT', { version: ergaenzt.payload.turnier.version, teilnehmer: ergaenztePaare.slice(0, 5) });
  assert.equal(wiederReduziert.status, 200);
  assert.equal(wiederReduziert.payload.turnier.teilnehmer.length, 5);

  const turnier = wiederReduziert.payload.turnier;
  const ergebnis = await anfrage(`ergebnis&turnier=${turnier.id}&spiel=${turnier.runden[0][0].id}`, 'PUT', { version: turnier.version, punkteA: 2, punkteB: 1 });
  assert.equal(ergebnis.status, 200);
  assert.equal(ergebnis.payload.turnier.runden[0][0].status, 'fertig');

  const gesperrteSpielwertung = await anfrage(`spielwertung&turnier=${turnier.id}`, 'PUT', { version: ergebnis.payload.turnier.version, gewinnsaetze: 3 });
  assert.equal(gesperrteSpielwertung.status, 400);

  const gesperrterModus = await anfrage(`turnier&turnier=${turnier.id}`, 'PUT', {
    version: ergebnis.payload.turnier.version, titel: turnier.titel, modus: 'ko', gewinnsaetze: 2,
    satzweise: false, anzahlTische: 3, teilnehmer: turnier.teilnehmer,
  });
  assert.equal(gesperrterModus.status, 400);

  const zuSpaetErgaenzt = [...ergaenztePaare, { id: 7, spieler: [{ name: 'A7' }, { name: 'B7' }] }];
  const gesperrteErgaenzung = await anfrage(`teilnehmer&turnier=${turnier.id}`, 'PUT', { version: ergebnis.payload.turnier.version, teilnehmer: zuSpaetErgaenzt });
  assert.equal(gesperrteErgaenzung.status, 400);

  const erfassungsart = await anfrage(`erfassungsart&turnier=${turnier.id}`, 'PUT', { version: ergebnis.payload.turnier.version, satzweise: true });
  assert.equal(erfassungsart.status, 200);
  assert.equal(erfassungsart.payload.turnier.satzweise, true);

  const konflikt = await anfrage(`tische&turnier=${turnier.id}`, 'PUT', { version: 1, anzahlTische: 3 });
  assert.equal(konflikt.status, 409);

  const geaendertePaare = erfassungsart.payload.turnier.teilnehmer.map(paar => ({ id: paar.id, spieler: paar.spieler.map(spieler => ({ name: spieler.name })) }));
  geaendertePaare[0].spieler[0].name = 'Neuer Name';
  const namen = await anfrage(`teilnehmer&turnier=${turnier.id}`, 'PUT', { version: erfassungsart.payload.turnier.version, teilnehmer: geaendertePaare });
  assert.equal(namen.status, 200);
  assert.equal(namen.payload.turnier.teilnehmer[0].name, 'Neuer Name / B1');
  assert.equal(namen.payload.turnier.runden[0][0].punkteA, 2);

  const sicherung = { format: 'turnierverwaltung-backup', version: 1, turnier: namen.payload.turnier };
  const importiert = await anfrage('importieren', 'POST', sicherung);
  assert.equal(importiert.status, 201);
  assert.notEqual(importiert.payload.turnier.id, turnier.id);
  assert.equal(importiert.payload.turnier.teilnehmer[0].name, 'Neuer Name / B1');
  assert.equal(importiert.payload.turnier.runden[0][0].punkteA, 2);

  const geloescht = await anfrage(`loeschen&turnier=${importiert.payload.turnier.id}`, 'DELETE', { version: importiert.payload.turnier.version });
  assert.equal(geloescht.status, 200);
  const geladen = await anfrage();
  assert.equal(geladen.payload.turniere.length, 1);
  assert.equal(geladen.payload.turniere[0].teilnehmer[0].name, 'Neuer Name / B1');
});

test('Schach-API verwaltet 10 bis 12 Spieler, Remis, Korrekturen und Sicherungen', async () => {
  const teilnehmer = Array.from({ length: 10 }, (_, index) => ({ spieler: [{ name: `Schachspieler ${index + 1}` }] }));
  const angelegt = await anfrage('anlegen', 'POST', { titel: 'Schach API-Test', sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer, anzahlTische: 5 });
  assert.equal(angelegt.status, 201);
  let turnier = angelegt.payload.turnier;
  assert.equal(turnier.sportart, 'schach');
  assert.equal(turnier.teilnehmer[0].name, 'Schachspieler 1');
  assert.equal(turnier.runden.length, 9);
  assert.equal(turnier.runden.flat().length, 45);
  assert.equal(turnier.gewinnsaetze, undefined);

  const aktualisieren = async (action, body, status = 200) => {
    const response = await anfrage(`${action}&turnier=${turnier.id}`, 'PUT', { version: turnier.version, ...body });
    assert.equal(response.status, status, response.payload.error);
    if (status === 200) turnier = response.payload.turnier;
    return response;
  };
  const zwoelf = [...turnier.teilnehmer, { spieler: [{ name: 'Schachspieler 11' }] }, { spieler: [{ name: 'Schachspieler 12' }] }];
  await aktualisieren('turnier', { ...turnier, teilnehmer: zwoelf });
  assert.equal(turnier.runden.length, 11);
  assert.equal(turnier.runden.flat().length, 66);

  // Auch der bestehende Teilnehmer-Endpunkt muss die Sportart erhalten.
  const alle = turnier.teilnehmer;
  await aktualisieren('teilnehmer', { teilnehmer: alle.slice(0, 11) });
  assert.equal(turnier.sportart, 'schach');
  assert.equal(turnier.runden.flat().length, 55);
  await aktualisieren('teilnehmer', { teilnehmer: alle });

  await aktualisieren('spielwertung', { gewinnsaetze: 3 }, 400);
  await aktualisieren('erfassungsart', { satzweise: true }, 400);
  await aktualisieren('ergebnis&spiel=r1-s1', { punkteA: 2, punkteB: 1 }, 400);
  await aktualisieren('ergebnis&spiel=r1-s1', { punkteA: 0.5, punkteB: 0.5 });
  assert.equal(turnier.runden[0][0].status, 'fertig');
  assert.equal(turnier.runden[0][0].sieger, null);
  const konflikt = await anfrage(`ergebnis&turnier=${turnier.id}&spiel=r1-s1`, 'PUT', { version: 1, punkteA: 1, punkteB: 0 });
  assert.equal(konflikt.status, 409);

  await aktualisieren('turnier', { ...turnier, teilnehmer: turnier.teilnehmer.slice(0, 11) }, 400);
  await aktualisieren('turnier', { ...turnier, sportart: 'tischtennis', teilnehmer: turnier.teilnehmer.map(person => ({ spieler: [person.spieler[0], { name: `Partner ${person.id}` }] })) }, 400);
  await aktualisieren('teilnehmer', { teilnehmer: turnier.teilnehmer.slice(0, 11) }, 400);
  const umbenannt = turnier.teilnehmer.map(person => ({ ...person, spieler: person.spieler.map(spieler => ({ ...spieler })) }));
  umbenannt[0].spieler[0].name = 'Geänderter Schachname';
  await aktualisieren('teilnehmer', { teilnehmer: umbenannt.reverse() });
  assert.equal(turnier.teilnehmer[0].name, 'Geänderter Schachname');
  assert.equal(turnier.runden[0][0].punkteA, 0.5);
  await aktualisieren('turnier', { ...turnier, titel: 'Schach geändert', anzahlTische: 6 });
  assert.equal(turnier.titel, 'Schach geändert');
  assert.equal(turnier.runden[0][0].punkteB, 0.5);

  await aktualisieren('ergebnis&spiel=r1-s1', { punkteA: 0, punkteB: 1 });
  assert.equal(turnier.runden[0][0].sieger, turnier.runden[0][0].b);
  await aktualisieren('ergebnis&spiel=r1-s1', { punkteA: 1, punkteB: 0 });
  assert.equal(turnier.runden[0][0].sieger, turnier.runden[0][0].a);
  await aktualisieren('ergebnis&spiel=r1-s1', { punkteA: null, punkteB: null });
  assert.equal(turnier.runden[0][0].status, 'offen');
  await aktualisieren('ergebnis&spiel=r1-s2', { punkteA: 0.5, punkteB: 0.5 });

  const importiert = await anfrage('importieren', 'POST', { format: 'turnierverwaltung-backup', version: 1, turnier });
  assert.equal(importiert.status, 201);
  assert.equal(importiert.payload.turnier.sportart, 'schach');
  assert.deepEqual(importiert.payload.turnier.runden, turnier.runden);
  const geladen = await anfrage();
  assert.deepEqual(geladen.payload.turniere.find(item => item.id === turnier.id), turnier);
  assert.ok(geladen.payload.turniere.some(item => item.sportart === 'tischtennis'));
});

test('Zuschauer sehen ohne Turnier-Link keine Turniere und können weder schreiben noch Sicherungen lesen', async () => {
  const publicData = await anfrage('', 'GET', undefined, gast);
  assert.equal(publicData.status, 200);
  assert.deepEqual(publicData.payload.turniere, []);
  assert.equal(publicData.payload.leitung.angemeldet, false);
  assert.equal(publicData.payload.leitung.eingerichtet, true);
  assert.equal(publicData.payload.verlauf, undefined);
  const vorher = await turnierDateien();
  for (const [action, method] of [['anlegen', 'POST'], ['importieren', 'POST'], ['turnier', 'PUT'], ['ergebnis', 'PUT'], ['loeschen', 'DELETE'], ['wiederherstellen', 'POST'], ['teilnehmer', 'PUT'], ['tische', 'PUT'], ['spielwertung', 'PUT'], ['erfassungsart', 'PUT'], ['umbenennen', 'PUT'], ['pin', 'POST']]) {
    assert.equal((await anfrage(`${action}&turnier=1`, method, {}, gast)).status, 401, action);
  }
  assert.equal((await anfrage('verlauf', 'GET', undefined, gast)).status, 401);
  assert.equal((await anfrage('stand&sicherung=../../leitung.json&seite=vorher', 'GET', undefined, gast)).status, 401);
  for (const pfad of ['/server/api.php', '/server/pin-einrichten.php', '/client/index.html', '/data/turniere.json', '/data/turniere/1/turnier.json', '/data/leitung.json', '/data/anmeldeversuche.json', '/DATA/leitung.json', '/%64ata/leitung.json', '/data/sitzungen/test', '/data/sicherungen/test.json']) {
    assert.equal((await fetch(basisUrl + pfad)).status, 403, pfad);
  }
  assert.equal((await fetch(`${basisUrl}/pin-einrichten.php`)).status, 404);
  assert.equal((await fetch(`${basisUrl}/`)).status, 200);
  assert.deepEqual(await turnierDateien(), vorher);
  assert.equal((await anfrage('umbenennen&turnier=1', 'PUT', { version: 1, titel: 'Angriff' }, leitung, { 'X-CSRF-Token': 'falsch' })).status, 403);
  assert.equal((await anfrage('anmelden', 'POST', { pin: '000000' }, gast)).status, 401);
  assert.equal((await anfrage('anmelden', 'POST', { pin: testPin }, gast, { 'X-CSRF-Token': '' })).status, 403);
});

test('Sicherungen zeigen vorher/nachher, stellen gelöschte Turniere wieder her und verhindern veraltetes Zurücksetzen', async () => {
  const teilnehmer = [1, 2, 3].map(id => ({ spieler: [{ name: `Sicherung ${id}` }] }));
  let turnier = (await anfrage('anlegen', 'POST', { titel: 'Sicherungstest', sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer })).payload.turnier;
  const id = turnier.id;
  turnier = (await anfrage(`ergebnis&turnier=${id}&spiel=r1-s1`, 'PUT', { version: turnier.version, punkteA: 0.5, punkteB: 0.5 })).payload.turnier;
  const remisStand = structuredClone(turnier);
  turnier = (await anfrage(`ergebnis&turnier=${id}&spiel=r1-s1`, 'PUT', { version: turnier.version, punkteA: 1, punkteB: 0 })).payload.turnier;
  const uebersicht = (await anfrage()).payload;
  assert.equal(uebersicht.zuletztBearbeitet, id, 'Das zuletzt geänderte Turnier wird nach dem Anmelden geöffnet.');
  assert.match(uebersicht.letzteAenderungen[id], /^\d{4}-\d{2}-\d{2}T/);
  const gastSicht = (await anfrage('', 'GET', undefined, gast)).payload;
  assert.equal(gastSicht.zuletztBearbeitet, null);
  assert.deepEqual(gastSicht.letzteAenderungen, {});
  const log = (await anfrage('verlauf')).payload.verlauf;
  const korrektur = log.find(eintrag => eintrag.turnierId === id && eintrag.vorherVersion === 2);
  assert.match(korrektur.beschreibung, /½:½.*1:0/);
  assert.equal(korrektur.vorher, undefined);
  const vorschau = await anfrage(`stand&sicherung=${korrektur.id}&seite=vorher`);
  assert.deepEqual(vorschau.payload.turnier, remisStand);
  assert.equal(vorschau.payload.aktuelleVersion, 3);
  assert.equal((await anfrage('stand&sicherung=../../leitung&seite=vorher')).status, 400);
  assert.equal((await anfrage(`stand&sicherung=${'f'.repeat(24)}&seite=vorher`)).status, 404);
  assert.equal((await anfrage(`loeschen&turnier=${id}`, 'DELETE', { version: turnier.version })).status, 200);
  const neu = (await anfrage('anlegen', 'POST', { titel: 'Anderes Turnier', sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer })).payload.turnier;
  assert.ok(neu.id > id, 'Gelöschte IDs dürfen nicht wiederverwendet werden.');
  const deletedPreview = (await anfrage(`stand&sicherung=${korrektur.id}&seite=vorher`)).payload;
  assert.equal(deletedPreview.aktuelleVersion, null);
  const restored = await anfrage('wiederherstellen', 'POST', { sicherung: korrektur.id, seite: 'vorher', version: null });
  assert.equal(restored.status, 200);
  assert.equal(restored.payload.turnier.id, id);
  assert.equal(restored.payload.turnier.version, 4);
  assert.deepEqual(restored.payload.turnier.runden, remisStand.runden);
  assert.equal((await anfrage('wiederherstellen', 'POST', { sicherung: korrektur.id, seite: 'vorher', version: null })).status, 409);
  const alle = (await anfrage()).payload.turniere;
  assert.deepEqual(alle.find(item => item.id === neu.id), neu);
  const wiederLog = (await anfrage('verlauf')).payload.verlauf;
  assert.equal(wiederLog[0].aktion, 'wiederherstellen');
  let sicherungen = 0;
  for (const ordner of (await readdir(join(tempOrdner, 'turniere'))).filter(name => /^[0-9]+$/.test(name))) sicherungen += (await readdir(join(tempOrdner, 'turniere', ordner, 'sicherungen'))).length;
  assert.equal(sicherungen, wiederLog.length);
  const sicherungsDateien = await Promise.all(wiederLog.filter(eintrag => eintrag.turnierId === id).map(async eintrag =>
    JSON.parse(await readFile(join(tempOrdner, 'turniere', String(id), 'sicherungen', eintrag.id + '.json'), 'utf8'))));
  assert.ok(sicherungsDateien.length >= 4 && sicherungsDateien.every(datei => !('vorher' in datei)), 'Sicherungen enthalten nur den neuen Stand.');
  assert.equal((await readdir(join(tempOrdner, 'turniere', String(neu.id)))).includes('turnier.json'), true);
  const roh = await readFile(join(tempOrdner, 'leitung.json'), 'utf8');
  assert.equal(roh.includes(testPin), false);
});

test('Fehlgeschlagene Sicherungen lassen aktuelle Daten und Verlauf unverändert', async () => {
  const turnier = (await anfrage()).payload.turniere[0];
  const dir = join(tempOrdner, 'turniere', String(turnier.id), 'sicherungen'), verschoben = join(tempOrdner, 'sicherungen-test');
  const daten = await turnierDateien();
  await rename(dir, verschoben);
  await writeFile(dir, 'Sicherungsordner absichtlich blockiert');
  try {
    assert.equal((await anfrage(`umbenennen&turnier=${turnier.id}`, 'PUT', { version: turnier.version, titel: 'Darf nicht gespeichert werden' })).status, 500);
    await rm(dir); await rename(verschoben, dir);
    assert.deepEqual(await turnierDateien(), daten);
  } finally { if (!(await stat(dir).catch(() => null))?.isDirectory()) { await rm(dir, { force: true }); await rename(verschoben, dir); } }
});

test('Turnierleitungen mit eigener PIN bearbeiten nur ihr Turnier, die Gesamtverwaltung verwaltet alle Turniere', async () => {
  const anlegen = async titel => (await anfrage('anlegen', 'POST', { titel, sportart: 'schach', modus: 'jeder-gegen-jeden',
    teilnehmer: [1, 2, 3].map(nr => ({ spieler: [{ name: `${titel} ${nr}` }] })) })).payload.turnier;
  let eigenes = await anlegen('Eigenes Turnier'); const fremdes = await anlegen('Fremdes Turnier');
  const turnierPin = '613579';
  const ohneLeitung = { cookie: '', csrf: '' };
  await anfrage('leitung', 'GET', undefined, ohneLeitung);
  assert.equal((await anfrage(`turnier-pin&turnier=${eigenes.id}`, 'POST', { pin: turnierPin }, ohneLeitung)).status, 401);
  assert.equal((await anfrage(`turnier-pin&turnier=${eigenes.id}`, 'POST', { pin: 'kurz' })).status, 400);
  assert.equal((await anfrage('turnier-pin&turnier=99999', 'POST', { pin: turnierPin })).status, 404);
  const gesetzt = await anfrage(`turnier-pin&turnier=${eigenes.id}`, 'POST', { pin: turnierPin });
  assert.equal(gesetzt.status, 200);
  assert.ok(gesetzt.payload.leitung.turnierPins.includes(eigenes.id));
  assert.equal((await readFile(join(tempOrdner, 'leitung.json'), 'utf8')).includes(turnierPin), false);

  const tl = { cookie: '', csrf: '' };
  await anfrage('leitung', 'GET', undefined, tl);
  assert.equal((await anfrage('anmelden', 'POST', { pin: turnierPin, turnier: fremdes.id }, tl)).status, 401, 'Turnier-PIN gilt nicht für andere Turniere.');
  const angemeldet = await anfrage('anmelden', 'POST', { pin: turnierPin, turnier: eigenes.id }, tl);
  assert.equal(angemeldet.status, 200);
  assert.deepEqual([angemeldet.payload.leitung.superadmin, angemeldet.payload.leitung.turniere], [false, [eigenes.id]]);
  assert.equal(angemeldet.payload.leitung.turnierPins, undefined);

  eigenes = (await anfrage(`ergebnis&turnier=${eigenes.id}&spiel=r1-s1`, 'PUT', { version: eigenes.version, punkteA: 1, punkteB: 0 }, tl)).payload.turnier;
  const umbenannt = await anfrage(`umbenennen&turnier=${eigenes.id}`, 'PUT', { version: eigenes.version, titel: 'Eigenes Turnier neu' }, tl);
  assert.equal(umbenannt.status, 200); eigenes = umbenannt.payload.turnier;
  const teilnehmer = eigenes.teilnehmer.map(person => ({ id: person.id, spieler: [{ name: `${person.name} geändert` }] }));
  const geaendert = await anfrage(`teilnehmer&turnier=${eigenes.id}`, 'PUT', { version: eigenes.version, teilnehmer }, tl);
  assert.equal(geaendert.status, 200, 'Turnierleitung darf Teilnehmer ändern.'); eigenes = geaendert.payload.turnier;

  assert.equal((await anfrage(`umbenennen&turnier=${fremdes.id}`, 'PUT', { version: fremdes.version, titel: 'Übernommen' }, tl)).status, 403);
  assert.equal((await anfrage(`ergebnis&turnier=${fremdes.id}&spiel=r1-s1`, 'PUT', { version: fremdes.version, punkteA: 1, punkteB: 0 }, tl)).status, 403);
  assert.equal((await anfrage('anlegen', 'POST', { titel: 'Neu', sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer: [] }, tl)).status, 403);
  assert.equal((await anfrage(`loeschen&turnier=${eigenes.id}`, 'DELETE', { version: eigenes.version }, tl)).status, 403);
  assert.equal((await anfrage(`turnier-pin&turnier=${eigenes.id}`, 'POST', { pin: '111111' }, tl)).status, 403);
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: turnierPin, neuePin: '111111' }, tl)).status, 400, 'Ohne Turnier keine Änderung der PIN der Gesamtverwaltung.');

  const verlauf = (await anfrage('verlauf', 'GET', undefined, tl)).payload.verlauf;
  assert.ok(verlauf.length >= 3 && verlauf.every(eintrag => eintrag.turnierId === eigenes.id));
  const fremderEintrag = (await anfrage('verlauf')).payload.verlauf.find(eintrag => eintrag.turnierId === fremdes.id);
  assert.equal((await anfrage(`stand&sicherung=${fremderEintrag.id}&seite=nachher`, 'GET', undefined, tl)).status, 403);
  assert.equal((await anfrage('wiederherstellen', 'POST', { sicherung: fremderEintrag.id, seite: 'nachher', version: fremdes.version }, tl)).status, 403);

  const neuePin = '624680';
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: '000000', neuePin, turnier: eigenes.id }, tl)).status, 400);
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: turnierPin, neuePin, turnier: eigenes.id }, tl)).status, 200);
  const zweitesGeraet = { cookie: '', csrf: '' };
  await anfrage('leitung', 'GET', undefined, zweitesGeraet);
  assert.equal((await anfrage('anmelden', 'POST', { pin: neuePin, turnier: eigenes.id }, zweitesGeraet)).status, 200);

  // Die Gesamtverwaltung ersetzt die PIN: bestehende Sitzungen der Turnierleitung verlieren den Zugriff.
  assert.equal((await anfrage(`turnier-pin&turnier=${eigenes.id}`, 'POST', { pin: '135792' })).status, 200);
  assert.equal((await anfrage('leitung', 'GET', undefined, tl)).payload.leitung.angemeldet, false);
  assert.equal((await anfrage(`umbenennen&turnier=${eigenes.id}`, 'PUT', { version: eigenes.version, titel: 'Zu spät' }, zweitesGeraet)).status, 401);

  // Beim Löschen verschwindet auch die Turnier-PIN.
  assert.equal((await anfrage(`loeschen&turnier=${eigenes.id}`, 'DELETE', { version: eigenes.version })).status, 200);
  assert.equal((await anfrage('leitung')).payload.leitung.turnierPins.includes(eigenes.id), false);
  assert.equal((await anfrage(`loeschen&turnier=${fremdes.id}`, 'DELETE', { version: fremdes.version })).status, 200);
});

test('PIN-Änderung und Abmeldung entziehen Sitzungen den Schreibzugriff', async () => {
  const zweite = { cookie: '', csrf: '' };
  await anfrage('leitung', 'GET', undefined, zweite);
  assert.equal((await anfrage('anmelden', 'POST', { pin: testPin }, zweite)).status, 200);
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: '000000', neuePin: '729481' })).status, 400);
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: testPin, neuePin: 'kurz' })).status, 400);
  assert.equal((await anfrage('pin', 'POST', { aktuellePin: testPin, neuePin: '729481' })).status, 200);
  assert.equal((await anfrage('verlauf', 'GET', undefined, zweite)).status, 401);
  assert.equal((await anfrage('leitung', 'GET', undefined, zweite)).payload.leitung.angemeldet, false);
  assert.equal((await anfrage('abmelden', 'POST', {})).payload.leitung.angemeldet, false);
  assert.equal((await anfrage('anlegen', 'POST', {})).status, 401);
  assert.equal((await anfrage('anmelden', 'POST', { pin: testPin })).status, 401);
  assert.equal((await anfrage('anmelden', 'POST', { pin: '729481' })).status, 200);
});

test('Zu viele falsche PINs werden auch mit neuen Sitzungen gebremst', async () => {
  for (let i = 0; i < 8; i++) {
    const neu = { cookie: '', csrf: '' };
    await anfrage('leitung', 'GET', undefined, neu);
    assert.equal((await anfrage('anmelden', 'POST', { pin: '000000' }, neu)).status, 401);
  }
  assert.equal((await anfrage('anmelden', 'POST', { pin: '729481' }, gast)).status, 429);
  assert.equal((await anfrage('verlauf')).status, 200, 'Bestehende Anmeldung bleibt nutzbar.');
});

test('Die frühere Sammeldatei wird verlustfrei in Turnierordner übernommen, ein beschädigtes Turnier betrifft nur sich selbst', async () => {
  const datei = join(tempOrdner, 'turniere.json');
  const alt = (await anfrage()).payload.turniere;
  const tischtennis = alt.find(turnier => turnier.sportart === 'tischtennis');
  const schach = alt.find(turnier => turnier.sportart === 'schach');
  delete tischtennis.sportart;
  // Frühere reine Turnierliste mit ausführlichem Altformat (name und spieler an jedem Teilnehmer)
  await writeFile(datei, JSON.stringify(alt));
  assert.deepEqual((await anfrage()).payload.turniere, alt);
  const dateien = await readdir(tempOrdner);
  assert.equal(dateien.includes('turniere.json'), false);
  assert.ok(dateien.includes('turniere.json.alt'));
  assert.equal((await anfrage(`umbenennen&turnier=${tischtennis.id}`, 'PUT', { version: tischtennis.version, titel: 'Nach Datenübernahme' })).status, 200);
  const ordner = id => join(tempOrdner, 'turniere', String(id));
  const gespeichertSchach = JSON.parse(await readFile(join(ordner(schach.id), 'turnier.json'), 'utf8'));
  assert.ok(gespeichertSchach.runden.flat().every(spiel => !Object.hasOwn(spiel, 'saetze')), 'Schachpartien werden ohne leere Satzlisten gespeichert.');
  assert.deepEqual(gespeichertSchach.runden.map(runde => runde.map(spiel => ({ ...spiel, saetze: spiel.saetze ?? [] }))), schach.runden);
  assert.deepEqual(Object.keys(gespeichertSchach.teilnehmer[0]).sort(), ['id', 'name'], 'Einzelspieler werden ohne redundante Spielerliste gespeichert.');
  const gespeichertTischtennis = JSON.parse(await readFile(join(ordner(tischtennis.id), 'turnier.json'), 'utf8'));
  assert.ok(gespeichertTischtennis.teilnehmer.every(paar => paar.spieler.length === 2 && !('name' in paar)));
  assert.equal(JSON.parse(await readFile(join(ordner(tischtennis.id), 'verlauf.json'), 'utf8')).at(-1).beschreibung, 'Turnier umbenannt');

  const kaputt = join(ordner(tischtennis.id), 'turnier.json'), vorher = await readFile(kaputt, 'utf8');
  await writeFile(kaputt, '{kaputt');
  try {
    assert.equal((await anfrage()).status, 500);
    assert.equal((await anfrage(`umbenennen&turnier=${tischtennis.id}`, 'PUT', { version: tischtennis.version + 1, titel: 'Nicht schreiben' })).status, 500);
    assert.equal(await readFile(kaputt, 'utf8'), '{kaputt');
    const anderes = await fetch(`${basisUrl}/api.php?turnier=${schach.id}`, { headers: { Cookie: leitung.cookie } });
    assert.equal(anderes.status, 200, 'Andere Turniere bleiben nutzbar.');
    assert.equal((await anfrage(`umbenennen&turnier=${schach.id}`, 'PUT', { version: schach.version, titel: schach.titel })).status, 200);
  } finally { await writeFile(kaputt, vorher); }
});

test('Einzelansicht lädt nur das gewählte Turnier und fällt bei ungültigen Links nicht auf alle zurück', async () => {
  const alle = (await anfrage()).payload.turniere;
  assert.ok(alle.length >= 2);
  const id = alle[1].id;
  for (const sitzung of [leitung, gast]) {
    const response = await fetch(`${basisUrl}/api.php?turnier=${id}`, { headers: { Cookie: sitzung.cookie } });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.turniere.map(t => t.id), [id]);
  }
  for (const [wert, status] of [['0', 400], ['abc', 400], ['99999999', 404]]) {
    const response = await fetch(`${basisUrl}/api.php?turnier=${wert}`);
    assert.equal(response.status, status);
    assert.equal((await response.json()).turniere, undefined);
  }
  assert.equal((await anfrage()).payload.turniere.length, alle.length);
});

test('API speichert Anwesenheit, Dreiergruppe und Spieltagsabschluss versionssicher mit Sicherungen', async () => {
  const teilnehmer = Array.from({ length: 11 }, (_, index) => ({ spieler: [{ name: `Anwesend ${index + 1}` }] }));
  let turnier = (await anfrage('anlegen', 'POST', { titel: 'Auslosungstest', sportart: 'schach', modus: 'jeder-gegen-jeden', durchgaenge: 2, teilnehmer })).payload.turnier;
  assert.equal(turnier.runden.flat().length, 110);
  const auswahl = { datum: '2026-10-23', anwesend: [1, 3, 5, 7, 9], freiePartien: false };
  assert.equal((await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: turnier.version }, gast)).status, 401);
  assert.equal((await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: turnier.version }, leitung, { 'X-CSRF-Token': '' })).status, 403);
  const draw = await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: turnier.version });
  assert.equal(draw.status, 200);
  turnier = draw.payload.turnier;
  const tag = turnier.spieltage[0];
  assert.equal(tag.gruppen.length, 2);
  assert.equal(tag.gruppen.filter(gruppe => gruppe.typ === 'dreier').length, 1);
  assert.deepEqual(tag.gruppen.flatMap(gruppe => gruppe.spieler).sort((a, b) => a - b), auswahl.anwesend);
  assert.equal((await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: 1 })).status, 409);
  // Eine Auslosung ohne Ergebnisse lässt sich vollständig zurücknehmen und danach neu auslosen.
  assert.equal((await anfrage(`auslosung-zuruecknehmen&turnier=${turnier.id}`, 'POST', { version: turnier.version }, gast)).status, 401);
  const zurueck = await anfrage(`auslosung-zuruecknehmen&turnier=${turnier.id}`, 'POST', { version: turnier.version });
  assert.equal(zurueck.status, 200); turnier = zurueck.payload.turnier;
  assert.deepEqual(turnier.spieltage, []);
  assert.equal((await anfrage(`auslosung-zuruecknehmen&turnier=${turnier.id}`, 'POST', { version: turnier.version })).status, 400);
  turnier = (await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: turnier.version })).payload.turnier;
  assert.equal((await anfrage(`turnier&turnier=${turnier.id}`, 'PUT', { ...turnier, durchgaenge: 1 })).status, 400);
  assert.equal((await anfrage(`teilnehmer&turnier=${turnier.id}`, 'PUT', { version: turnier.version, teilnehmer: turnier.teilnehmer.slice(0, 10) })).status, 400);
  const publicStand = (await (await fetch(`${basisUrl}/api.php?turnier=${turnier.id}`, { headers: { Cookie: gast.cookie } })).json()).turniere[0];
  assert.deepEqual(publicStand.spieltage, turnier.spieltage);
  const spielId = turnier.spieltage[0].gruppen[0].spiele[0];
  turnier = (await anfrage(`ergebnis&turnier=${turnier.id}&spiel=${spielId}`, 'PUT', { version: turnier.version, punkteA: 0.5, punkteB: 0.5 })).payload.turnier;
  assert.equal((await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, version: turnier.version })).status, 400);
  assert.equal((await anfrage(`auslosung-zuruecknehmen&turnier=${turnier.id}`, 'POST', { version: turnier.version })).status, 400);
  const beendet = await anfrage(`spieltag-beenden&turnier=${turnier.id}`, 'POST', { version: turnier.version });
  assert.equal(beendet.status, 200); turnier = beendet.payload.turnier;
  assert.equal(turnier.spieltage[0].status, 'beendet');
  const naechster = await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { ...auswahl, datum: '2026-10-30', version: turnier.version });
  assert.equal(naechster.status, 200); turnier = naechster.payload.turnier;
  assert.equal(turnier.spieltage.length, 2);
  assert.ok(!turnier.spieltage[1].gruppen.flatMap(gruppe => gruppe.spiele).includes(spielId));
  const backup = { format: 'turnierverwaltung-backup', version: 1, turnier };
  const importiert = await anfrage('importieren', 'POST', backup);
  assert.equal(importiert.status, 201);
  assert.deepEqual(importiert.payload.turnier.spieltage, turnier.spieltage);
  assert.deepEqual(importiert.payload.turnier.runden, turnier.runden);
  backup.turnier.spieltage[0].gruppen[0].spiele[0] = 'fremdes-spiel';
  assert.equal((await anfrage('importieren', 'POST', backup)).status, 400);
  const log = (await anfrage('verlauf')).payload.verlauf;
  const auslosung = log.find(eintrag => eintrag.turnierId === turnier.id && eintrag.aktion === 'auslosen');
  assert.equal(auslosung.beschreibung, 'Anwesende Spieler ausgelost');
  const vorschau = (await anfrage(`stand&sicherung=${auslosung.id}&seite=nachher`)).payload;
  assert.equal(vorschau.turnier.spieltage.length, 2);
});

test('Schachturnier wird über Spieltage mit Nachträgen vollständig abgeschlossen und sperrt dann neue Spieltage', async () => {
  const teilnehmer = ['Greta', 'Ben', 'Clara', 'David'].map(name => ({ spieler: [{ name }] }));
  let turnier = (await anfrage('anlegen', 'POST', { titel: 'Abschlusstest', sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer })).payload.turnier;
  const alle = turnier.teilnehmer.map(person => person.id);
  const ergebnis = async (spielId, punkteA, punkteB) => {
    const antwort = await anfrage(`ergebnis&turnier=${turnier.id}&spiel=${spielId}`, 'PUT', { version: turnier.version, punkteA, punkteB });
    assert.equal(antwort.status, 200, antwort.payload.error); turnier = antwort.payload.turnier;
  };
  const auslosen = async (datum, anwesend) => anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { version: turnier.version, datum, anwesend, freiePartien: false });
  const beenden = async () => {
    const antwort = await anfrage(`spieltag-beenden&turnier=${turnier.id}`, 'POST', { version: turnier.version });
    assert.equal(antwort.status, 200); turnier = antwort.payload.turnier;
  };
  const offen = () => turnier.runden.flat().filter(spiel => spiel.status === 'offen');

  // Erster Spieltag: nur eine von zwei Partien gespeichert, dann beendet.
  let antwort = await auslosen('2026-10-04', alle);
  assert.equal(antwort.status, 200); turnier = antwort.payload.turnier;
  const [erste, zweite] = turnier.spieltage[0].gruppen.map(gruppe => gruppe.spiele[0]);
  await ergebnis(erste, 1, 0);
  await beenden();
  assert.equal(turnier.spieltage[0].status, 'beendet');

  // Nachtrag und Korrektur nach Spieltagsende.
  await ergebnis(zweite, 0.5, 0.5);
  await ergebnis(erste, 0, 1);
  const nachgetragen = turnier.runden.flat().find(spiel => spiel.id === zweite);
  assert.deepEqual([nachgetragen.status, nachgetragen.sieger], ['fertig', null]);
  assert.equal(turnier.runden.flat().find(spiel => spiel.id === erste).sieger, turnier.runden.flat().find(spiel => spiel.id === erste).b);
  assert.equal(turnier.spieltage.length, 1);

  // Weitere Spieltage, bis alle Partien gespielt sind.
  for (let tag = 1; offen().length; tag++) {
    const naechste = offen()[0];
    antwort = await auslosen(`2026-11-${String(tag).padStart(2, '0')}`, [naechste.a, naechste.b]);
    assert.equal(antwort.status, 200, antwort.payload.error); turnier = antwort.payload.turnier;
    for (const id of turnier.spieltage.at(-1).gruppen.flatMap(gruppe => gruppe.spiele)) await ergebnis(id, 1, 0);
    await beenden();
  }
  assert.equal(turnier.runden.flat().filter(spiel => spiel.status === 'fertig').length, 6);
  assert.ok(turnier.spieltage.every(tag => tag.status === 'beendet'));

  // Abgeschlossen: kein neuer Spieltag, Korrektur bleibt möglich.
  for (const freiePartien of [false, true]) {
    antwort = await anfrage(`auslosen&turnier=${turnier.id}`, 'POST', { version: turnier.version, datum: '2026-12-01', anwesend: alle, freiePartien });
    assert.equal(antwort.status, 400);
    assert.equal(antwort.payload.error, 'Das Turnier ist abgeschlossen. Alle Partien sind gespielt.');
  }
  await ergebnis(zweite, 1, 0);

  // Ein gelöschtes Ergebnis öffnet das Turnier wieder für die Auslosung.
  await ergebnis(zweite, null, null);
  const wieder = turnier.runden.flat().find(spiel => spiel.id === zweite);
  antwort = await auslosen('2026-12-01', [wieder.a, wieder.b]);
  assert.equal(antwort.status, 200, antwort.payload.error);
  assert.deepEqual(antwort.payload.turnier.spieltage.at(-1).gruppen.flatMap(gruppe => gruppe.spiele), [zweite]);
});

const schachTurnier = async (titel, extra = {}) => {
  const teilnehmer = ['Greta', 'Ben', 'Clara', 'David'].map(name => ({ spieler: [{ name }] }));
  const turnier = (await anfrage('anlegen', 'POST', { titel, sportart: 'schach', modus: 'jeder-gegen-jeden', teilnehmer, ...extra })).payload.turnier;
  let stand = turnier;
  const schritt = async (action, method, body) => {
    const antwort = await anfrage(`${action}&turnier=${stand.id}`, method, { version: stand.version, ...body });
    if (antwort.status === 200) stand = antwort.payload.turnier;
    return antwort;
  };
  return {
    stand: () => stand,
    auslosen: (datum, anwesend, paarungen) => schritt('auslosen', 'POST', { datum, anwesend, freiePartien: false, paarungen }),
    ergebnis: (id, punkteA, punkteB) => schritt(`ergebnis&spiel=${encodeURIComponent(id)}`, 'PUT', { punkteA, punkteB }),
    beenden: () => schritt('spieltag-beenden', 'POST', {}),
  };
};

test('Sicherung mit einer an einem späteren Spieltag neu ausgelosten Partie lässt sich importieren', async () => {
  const t = await schachTurnier('Importtest Neuauslosung');
  const alle = t.stand().teilnehmer.map(person => person.id);
  assert.equal((await t.auslosen('2026-11-01', alle)).status, 200);
  const offen = t.stand().spieltage[0].gruppen[0];
  assert.equal((await t.beenden()).status, 200);
  assert.equal((await t.auslosen('2026-11-08', offen.spieler)).status, 200);
  const [tag1, tag2] = t.stand().spieltage;
  assert.deepEqual(tag2.gruppen.flatMap(gruppe => gruppe.spiele), offen.spiele);
  assert.ok(tag1.gruppen.flatMap(gruppe => gruppe.spiele).includes(offen.spiele[0]));
  const importiert = await anfrage('importieren', 'POST', { format: 'turnierverwaltung-backup', version: 1, turnier: t.stand() });
  assert.equal(importiert.status, 201, importiert.payload.error);
  assert.deepEqual(importiert.payload.turnier.spieltage, t.stand().spieltage);
});

test('Bei Hin- und Rückspiel ist das Turnier erst nach beiden Partien jeder Paarung abgeschlossen', async () => {
  const t = await schachTurnier('Hin- und Rückspiel bis zum Abschluss', { durchgaenge: 2 });
  assert.equal(t.stand().runden.flat().length, 12);
  // Erster Spieltag: nur das Hinspiel jeder Paarung wird gespielt.
  assert.equal((await t.auslosen('2026-11-01', t.stand().teilnehmer.map(person => person.id))).status, 200);
  for (const gruppe of t.stand().spieltage[0].gruppen) {
    assert.equal(gruppe.spiele.length, 2);
    assert.equal((await t.ergebnis(gruppe.spiele[0], 1, 0)).status, 200);
  }
  assert.equal((await t.beenden()).status, 200);
  const offen = () => t.stand().runden.flat().filter(spiel => spiel.status === 'offen');
  assert.equal(offen().length, 10);
  for (let tag = 2; offen().length; tag++) {
    const naechste = offen()[0];
    const antwort = await t.auslosen(`2026-11-${String(tag).padStart(2, '0')}`, [naechste.a, naechste.b]);
    assert.equal(antwort.status, 200, antwort.payload.error);
    const spiele = t.stand().spieltage.at(-1).gruppen.flatMap(gruppe => gruppe.spiele);
    assert.ok(spiele.every(id => t.stand().runden.flat().find(spiel => spiel.id === id).status === 'offen'));
    for (const id of spiele) await t.ergebnis(id, 0.5, 0.5);
    // Solange noch eine Partie offen ist, bleibt eine weitere Auslosung möglich.
    assert.equal((await t.beenden()).status, 200);
  }
  assert.equal(t.stand().runden.flat().filter(spiel => spiel.status === 'fertig').length, 12);
  const gesperrt = await t.auslosen('2026-12-01', t.stand().teilnehmer.map(person => person.id));
  assert.equal(gesperrt.status, 400);
  assert.equal(gesperrt.payload.error, 'Das Turnier ist abgeschlossen. Alle Partien sind gespielt.');
});

test('Neu auslosen ist erst wieder möglich, wenn alle Ergebnisse des laufenden Spieltags gelöscht sind', async () => {
  const t = await schachTurnier('Neu auslosen nach Löschen');
  const alle = t.stand().teilnehmer.map(person => person.id);
  assert.equal((await t.auslosen('2026-11-01', alle)).status, 200);
  const [erste, zweite] = t.stand().spieltage[0].gruppen.map(gruppe => gruppe.spiele[0]);
  assert.equal((await t.ergebnis(erste, 1, 0)).status, 200);
  assert.equal((await t.ergebnis(zweite, 0, 1)).status, 200);
  assert.equal((await t.auslosen('2026-11-01', alle)).status, 400);
  assert.equal((await t.ergebnis(erste, null, null)).status, 200);
  const nochGesperrt = await t.auslosen('2026-11-01', alle);
  assert.equal(nochGesperrt.status, 400);
  assert.match(nochGesperrt.payload.error, /laufenden Spieltag beenden/);
  assert.equal((await t.ergebnis(zweite, null, null)).status, 200);
  const neu = await t.auslosen('2026-11-02', alle);
  assert.equal(neu.status, 200, neu.payload.error);
  assert.equal(t.stand().spieltage.length, 1);
  assert.equal(t.stand().spieltage[0].datum, '2026-11-02');
  assert.equal(t.stand().runden.flat().filter(spiel => spiel.status === 'fertig').length, 0);
});

test('Turnierleitung kann die Paarungen eines Spieltags selbst festlegen', async () => {
  const t = await schachTurnier('Händische Paarungen', { durchgaenge: 2 });
  const [g, b, c, d] = t.stand().teilnehmer.map(person => person.id);
  for (const paarungen of [[], [[g, b], [c, c]], [[g, b, c], [d]], [[g, b], [c, 99]], [[g, b, c], [g, d, b]]]) {
    assert.equal((await t.auslosen('2026-11-01', [g, b, c, d], paarungen)).status, 400);
  }
  // Nicht eingeteilte Anwesende pausieren.
  let antwort = await t.auslosen('2026-11-01', [g, b, c, d], [[g, b]]);
  assert.equal(antwort.status, 200, antwort.payload.error);
  assert.deepEqual(antwort.payload.turnier.spieltage[0].pausierend, [c, d]);
  antwort = await t.auslosen('2026-11-01', [g, b, c, d], [[c, g], [d, b]]);
  assert.equal(antwort.status, 200, antwort.payload.error);
  let tag = antwort.payload.turnier.spieltage[0];
  assert.deepEqual(tag.gruppen.map(gruppe => gruppe.spieler), [[c, g], [d, b]]);
  assert.equal('pausierend' in tag, false);
  // Bei Hin- und Rückspiel gehören beide offenen Partien zum Paar.
  assert.ok(tag.gruppen.every(gruppe => gruppe.spiele.length === 2));
  antwort = await t.auslosen('2026-11-01', [g, b, c], [[g, b, c]]);
  assert.equal(antwort.status, 200, antwort.payload.error);
  const stand = t.stand(); tag = stand.spieltage[0];
  assert.equal(stand.spieltage.length, 1);
  assert.deepEqual([tag.zentrum, tag.gruppen[0].typ, tag.gruppen[0].spiele.length], [g, 'dreier', 2]);
  const partien = new Map(stand.runden.flat().map(spiel => [spiel.id, spiel]));
  assert.deepEqual(tag.gruppen[0].spiele.map(id => [partien.get(id).a, partien.get(id).b].includes(g)), [true, true]);
  const t2 = await schachTurnier('Händische Paarungen gespielt');
  const [x, y] = t2.stand().teilnehmer.map(person => person.id);
  assert.equal((await t2.auslosen('2026-11-01', [x, y])).status, 200);
  assert.equal((await t2.ergebnis(t2.stand().spieltage[0].gruppen[0].spiele[0], 1, 0)).status, 200);
  assert.equal((await t2.beenden()).status, 200);
  const gespielt = await t2.auslosen('2026-11-08', [x, y], [[x, y]]);
  assert.equal(gespielt.status, 400);
  assert.match(gespielt.payload.error, /keine offene Partie mehr/);
});

test('Turnierdateien und Sicherungen sparen leere Satzlisten, API und Wiederherstellung ergänzen sie', async () => {
  const teilnehmer = Array.from({ length: 5 }, (_, i) => ({ spieler: [{ name: `Kompakt A${i}` }, { name: `Kompakt B${i}` }] }));
  const angelegt = await anfrage('anlegen', 'POST', { titel: 'Kompakte Satzlisten', modus: 'jeder-gegen-jeden', teilnehmer });
  assert.equal(angelegt.status, 201);
  const original = angelegt.payload.turnier, id = original.id;
  const pfad = join(tempOrdner, 'turniere', String(id));
  const roh = JSON.parse(await readFile(join(pfad, 'turnier.json'), 'utf8'));
  assert.ok(roh.runden.flat().every(spiel => !Object.hasOwn(spiel, 'saetze')));
  const geladen = await anfrage();
  assert.equal(geladen.status, 200);
  assert.deepEqual(geladen.payload.turniere.find(t => t.id === id), original);

  const saetze = [{ a: 11, b: 9 }, { a: 8, b: 11 }, { a: 12, b: 10 }];
  const ergebnis = await anfrage(`ergebnis&turnier=${id}&spiel=r1-s1`, 'PUT', { version: original.version, saetze });
  assert.equal(ergebnis.status, 200);
  const nachher = JSON.parse(await readFile(join(pfad, 'turnier.json'), 'utf8'));
  assert.deepEqual(nachher.runden[0][0].saetze, saetze);
  assert.ok(!Object.hasOwn(nachher.runden[0][1], 'saetze'));
  const verlauf = JSON.parse(await readFile(join(pfad, 'verlauf.json'), 'utf8'));
  const sicherung = JSON.parse(await readFile(join(pfad, 'sicherungen', `${verlauf.at(-1).id}.json`), 'utf8'));
  assert.deepEqual(sicherung.nachher.runden[0][0].saetze, saetze);
  assert.ok(!Object.hasOwn(sicherung.nachher.runden[0][1], 'saetze'));
  const vorschau = await anfrage(`stand&sicherung=${verlauf.at(-1).id}&seite=vorher`);
  assert.equal(vorschau.status, 200);
  assert.deepEqual(vorschau.payload.turnier, original);
  const restored = await anfrage('wiederherstellen', 'POST', { sicherung: verlauf.at(-1).id, seite: 'vorher', version: ergebnis.payload.turnier.version });
  assert.equal(restored.status, 200);
  assert.ok(restored.payload.turnier.runden.flat().every(spiel => Array.isArray(spiel.saetze) && spiel.saetze.length === 0));
  const erneut = JSON.parse(await readFile(join(pfad, 'turnier.json'), 'utf8'));
  assert.ok(erneut.runden.flat().every(spiel => !Object.hasOwn(spiel, 'saetze')));
});
