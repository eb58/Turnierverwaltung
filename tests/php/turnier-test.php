<?php
declare(strict_types=1);

define('TURNIER_API_NO_DISPATCH', true);
require dirname(__DIR__, 2) . '/server/api.php';

$tests = [];
function test(string $name, callable $test): void { global $tests; $tests[$name] = $test; }
function gleich(mixed $erwartet, mixed $tatsaechlich, string $hinweis = ''): void
{
    if ($erwartet !== $tatsaechlich) throw new RuntimeException(($hinweis ? $hinweis . ': ' : '') . 'erwartet ' . var_export($erwartet, true) . ', erhalten ' . var_export($tatsaechlich, true));
}
function wahr(bool $wert, string $hinweis): void { if (!$wert) throw new RuntimeException($hinweis); }
function apiFehler(callable $aufruf): void
{
    try { $aufruf(); } catch (ApiError) { return; }
    throw new RuntimeException('ApiError erwartet.');
}
function payload(int $anzahl, string $modus = 'jeder-gegen-jeden'): array
{
    $paare = [];
    for ($i = 1; $i <= $anzahl; $i++) $paare[] = ['spieler' => [['name' => 'A' . $i], ['name' => 'B' . $i]]];
    return ['titel' => 'Testturnier', 'modus' => $modus, 'teilnehmer' => $paare, 'anzahlTische' => null];
}

test('Jeder-gegen-jeden erzeugt für 5 bis 32 Paare jede Begegnung genau einmal', function (): void {
    for ($n = 5; $n <= 32; $n++) {
        $turnier = neuesTurnier(payload($n), 1); $begegnungen = [];
        foreach ($turnier['runden'] as $runde) {
            $inRunde = [];
            foreach ($runde as $spiel) {
                wahr(!isset($inRunde[$spiel['a']]) && !isset($inRunde[$spiel['b']]), "Paar doppelt in einer Runde bei $n Teilnehmern");
                $inRunde[$spiel['a']] = $inRunde[$spiel['b']] = true;
                $ids = [$spiel['a'], $spiel['b']]; sort($ids); $begegnungen[implode('-', $ids)] = true;
            }
        }
        gleich((int) ($n * ($n - 1) / 2), count($begegnungen), "Begegnungszahl bei $n Teilnehmern");
    }
});

test('K.-o. ermittelt für 5 bis 32 Paare mit n-1 Spielen einen Sieger', function (): void {
    for ($n = 5; $n <= 32; $n++) {
        $turnier = neuesTurnier(payload($n, 'ko'), 1); $gespielt = 0;
        foreach (array_keys($turnier['runden']) as $r) foreach (array_keys($turnier['runden'][$r]) as $s) {
            $spiel = $turnier['runden'][$r][$s];
            if ($spiel['status'] === 'freilos') continue;
            gleich('offen', $spiel['status']);
            $turnier = turnierErgebnis($turnier, $spiel['id'], ['punkteA' => 2, 'punkteB' => 0]); $gespielt++;
        }
        gleich($n - 1, $gespielt, "Spielzahl bei $n Teilnehmern");
        wahr($turnier['runden'][count($turnier['runden']) - 1][0]['sieger'] !== null, "Sieger fehlt bei $n Teilnehmern");
    }
});

test('Neun Doppelpaare spielen zuerst vier Begegnungen mit einem Freilos', function (): void {
    $turnier = neuesTurnier(payload(9, 'ko'), 1);
    gleich('kompakt', $turnier['koSchema']);
    gleich(5, count($turnier['runden'][0]));
    gleich(1, count(array_filter($turnier['runden'][0], fn(array $spiel): bool => $spiel['status'] === 'freilos')));
    gleich(4, count(array_filter($turnier['runden'][0], fn(array $spiel): bool => $spiel['status'] === 'offen')));
    gleich([3, 2, 1], array_map('count', array_slice($turnier['runden'], 1)));
});

test('Ungespielte alte K.-o.-Turniere werden umgestellt, begonnene bleiben erhalten', function (): void {
    $alt = payload(9, 'ko'); $alt['koSchema'] = 'klassisch';
    $ungespielt = neuesTurnier($alt, 1);
    $begonnen = neuesTurnier($alt, 2);
    $spielId = $begonnen['runden'][0][7]['id'];
    $begonnen = turnierErgebnis($begonnen, $spielId, ['punkteA' => 2, 'punkteB' => 0]);
    $turniere = [$ungespielt, $begonnen];
    ungespielteKoTurniereUmstellen($turniere);
    gleich('kompakt', $turniere[0]['koSchema']);
    gleich(5, count($turniere[0]['runden'][0]));
    gleich($ungespielt['version'] + 1, $turniere[0]['version']);
    gleich('klassisch', $turniere[1]['koSchema']);
    gleich(8, count($turniere[1]['runden'][0]));
});

test('Ein nicht umstellbares Altturnier blockiert die übrigen Turniere nicht', function (): void {
    $alt = payload(9, 'ko'); $alt['koSchema'] = 'klassisch';
    $ungueltig = neuesTurnier($alt, 1);
    // Nach heutigen Regeln zu wenige Paare, etwa aus einer früheren Programmversion.
    $ungueltig['teilnehmer'] = array_slice($ungueltig['teilnehmer'], 0, 3);
    $turniere = [$ungueltig, neuesTurnier($alt, 2)];
    $log = ini_set('error_log', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null');
    try { ungespielteKoTurniereUmstellen($turniere); } finally { ini_set('error_log', (string) $log); }
    gleich($ungueltig, $turniere[0], 'Ungültiges Altturnier bleibt unverändert');
    gleich('kompakt', $turniere[1]['koSchema']);
});

test('Korrektur eines K.-o.-Siegers setzt nur betroffene Folgespiele zurück', function (): void {
    $turnier = neuesTurnier(payload(8, 'ko'), 1);
    foreach (array_keys($turnier['runden']) as $r) foreach (array_keys($turnier['runden'][$r]) as $s) {
        $turnier = turnierErgebnis($turnier, $turnier['runden'][$r][$s]['id'], ['punkteA' => 2, 'punkteB' => 0]);
    }
    $turnier = turnierErgebnis($turnier, 'r1-s1', ['punkteA' => 0, 'punkteB' => 2]);
    gleich('offen', $turnier['runden'][1][0]['status']);
    gleich(null, $turnier['runden'][1][0]['punkteA']);
    gleich('fertig', $turnier['runden'][1][1]['status']);
    gleich('wartet', $turnier['runden'][2][0]['status']);
});

test('Leeres Satzergebnis öffnet ein gespeichertes Spiel wieder', function (): void {
    $turnier = neuesTurnier(payload(5), 1); $id = $turnier['runden'][0][0]['id'];
    $turnier = turnierErgebnis($turnier, $id, ['punkteA' => 2, 'punkteB' => 1]);
    $turnier = turnierErgebnis($turnier, $id, ['saetze' => []]);
    gleich('offen', $turnier['runden'][0][0]['status']); gleich(null, $turnier['runden'][0][0]['punkteA']);
});

test('Satzwertung akzeptiert reguläre Ergebnisse und lehnt ungültige ab', function (): void {
    gleich([2, 0], satzErgebnis([['a' => 11, 'b' => 0], ['a' => 14, 'b' => 12]], 2));
    gleich([2, 1], satzErgebnis([['a' => 0, 'b' => 11], ['a' => 11, 'b' => 0], ['a' => 11, 'b' => 1]], 2));
    gleich([3, 1], satzErgebnis([['a' => 11, 'b' => 0], ['a' => 0, 'b' => 11], ['a' => 11, 'b' => 5], ['a' => 11, 'b' => 8]], 3));
    apiFehler(fn() => satzErgebnis([['a' => 11, 'b' => 10], ['a' => 11, 'b' => 0]], 2));
    apiFehler(fn() => satzErgebnis([['a' => 11, 'b' => 0], ['a' => 11, 'b' => 0], ['a' => 11, 'b' => 0]], 2));
});

test('Best of 3 ist Standard und Best of 5 kann gewählt werden', function (): void {
    $standard = neuesTurnier(payload(5), 1);
    gleich(2, $standard['gewinnsaetze']); gleich(false, $standard['satzweise']);
    $bestOfFive = payload(5); $bestOfFive['gewinnsaetze'] = 3;
    $turnier = neuesTurnier($bestOfFive, 1);
    gleich(3, $turnier['gewinnsaetze']);
    $spielId = $turnier['runden'][0][0]['id'];
    gleich('fertig', turnierErgebnis($turnier, $spielId, ['punkteA' => 3, 'punkteB' => 2])['runden'][0][0]['status']);
});

test('Wartende Spiele und Freilose können nicht gespielt werden', function (): void {
    $turnier = neuesTurnier(payload(5, 'ko'), 1);
    $freilos = array_values(array_filter($turnier['runden'][0], fn(array $spiel): bool => $spiel['status'] === 'freilos'))[0];
    $wartend = array_values(array_filter(array_merge(...$turnier['runden']), fn(array $spiel): bool => $spiel['status'] === 'wartet'))[0];
    apiFehler(fn() => turnierErgebnis($turnier, $freilos['id'], ['punkteA' => 2, 'punkteB' => 0]));
    apiFehler(fn() => turnierErgebnis($turnier, $wartend['id'], ['punkteA' => 2, 'punkteB' => 0]));
});

test('Teilnehmergrenzen, doppelte Namen und Tischanzahl werden validiert', function (): void {
    apiFehler(fn() => neuesTurnier(payload(4), 1));
    apiFehler(fn() => neuesTurnier(payload(33), 1));
    $doppelt = payload(5); $doppelt['teilnehmer'][1]['spieler'][0]['name'] = 'A1';
    apiFehler(fn() => neuesTurnier($doppelt, 1));
    gleich(null, tischanzahl(null)); gleich(3, tischanzahl(3)); apiFehler(fn() => tischanzahl(0));
});

function schachPayload(int $anzahl): array
{
    return ['titel' => 'Schachturnier', 'sportart' => 'schach', 'modus' => 'jeder-gegen-jeden',
        'teilnehmer' => array_map(fn(int $id): array => ['spieler' => [['name' => 'Spieler ' . $id]]], range(1, $anzahl))];
}

test('Schach erzeugt für 2 bis 32 Spieler vollständige Paarungen und ausgeglichene Farben', function (): void {
    for ($n = 2; $n <= 32; $n++) {
        $turnier = neuesTurnier(schachPayload($n), 1); $begegnungen = []; $farben = []; $pausen = [];
        gleich($n % 2 ? $n : $n - 1, count($turnier['runden']));
        foreach ($turnier['runden'] as $runde) {
            $inRunde = [];
            gleich(intdiv($n, 2), count($runde));
            foreach ($runde as $spiel) {
                wahr($spiel['a'] !== $spiel['b'], 'Ein Spieler spielt gegen sich selbst.');
                wahr(!isset($inRunde[$spiel['a']]) && !isset($inRunde[$spiel['b']]), "Spieler doppelt in einer Runde bei $n Spielern");
                $inRunde[$spiel['a']] = $inRunde[$spiel['b']] = true;
                $ids = [$spiel['a'], $spiel['b']]; sort($ids);
                $key = implode('-', $ids); wahr(!isset($begegnungen[$key]), 'Doppelte Paarung.'); $begegnungen[$key] = true;
                $farben[$spiel['a']]['weiss'] = ($farben[$spiel['a']]['weiss'] ?? 0) + 1;
                $farben[$spiel['b']]['schwarz'] = ($farben[$spiel['b']]['schwarz'] ?? 0) + 1;
            }
            foreach ($turnier['teilnehmer'] as $person) {
                if (!isset($inRunde[$person['id']])) $pausen[$person['id']] = ($pausen[$person['id']] ?? 0) + 1;
            }
        }
        gleich((int) ($n * ($n - 1) / 2), count($begegnungen));
        foreach ($turnier['teilnehmer'] as $person) {
            $weiss = $farben[$person['id']]['weiss'] ?? 0; $schwarz = $farben[$person['id']]['schwarz'] ?? 0;
            gleich($n - 1, $weiss + $schwarz);
            wahr(abs($weiss - $schwarz) <= 1, "Unausgeglichene Farben bei $n Spielern");
            gleich($n % 2, $pausen[$person['id']] ?? 0);
        }
    }
});

test('Schach akzeptiert alle Ergebnisse und setzt bei Remis keinen Sieger', function (): void {
    $turnier = neuesTurnier(schachPayload(10), 1); $spiel = $turnier['runden'][0][0];
    foreach ([[1, 0, $spiel['a']], [0, 1, $spiel['b']], [0.5, 0.5, null]] as [$a, $b, $sieger]) {
        $turnier = turnierErgebnis($turnier, $spiel['id'], ['punkteA' => $a, 'punkteB' => $b]);
        gleich('fertig', $turnier['runden'][0][0]['status']);
        gleich($sieger, $turnier['runden'][0][0]['sieger']);
    }
    $turnier = turnierErgebnis($turnier, $spiel['id'], ['punkteA' => null, 'punkteB' => null]);
    gleich('offen', $turnier['runden'][0][0]['status']);
    gleich(null, $turnier['runden'][0][0]['punkteA']);
    gleich(null, $turnier['runden'][0][0]['sieger']);
    foreach ([[0, 0], [1, 1], [2, 1], [0.5, 0], [null, 1], ['1', 0], [true, 0], [-1, 2]] as [$a, $b]) {
        apiFehler(fn() => turnierErgebnis($turnier, $spiel['id'], ['punkteA' => $a, 'punkteB' => $b]));
    }
    apiFehler(fn() => turnierErgebnis($turnier, $spiel['id'], ['saetze' => []]));
    apiFehler(fn() => turnierErgebnis($turnier, $spiel['id'], []));
});

test('Schachsicherungen erhalten Farben, Remis und offene Partien', function (): void {
    $turnier = neuesTurnier(schachPayload(11), 1);
    $turnier = turnierErgebnis($turnier, 'r1-s1', ['punkteA' => 0.5, 'punkteB' => 0.5]);
    $turnier = turnierErgebnis($turnier, 'r2-s1', ['punkteA' => 0, 'punkteB' => 1]);
    $payload = ['format' => 'turnierverwaltung-backup', 'version' => 1, 'turnier' => $turnier];
    $importiert = importiertesTurnier($payload, 2);
    gleich('schach', $importiert['sportart']);
    gleich($turnier['runden'], $importiert['runden']);
    $payload['turnier']['runden'][0][0]['punkteA'] = 2;
    apiFehler(fn() => importiertesTurnier($payload, 3));
    $payload['turnier'] = $turnier;
    [$payload['turnier']['runden'][0][0]['a'], $payload['turnier']['runden'][0][0]['b']] = [$turnier['runden'][0][0]['b'], $turnier['runden'][0][0]['a']];
    apiFehler(fn() => importiertesTurnier($payload, 3));
});

test('Schach validiert Einzelspieler und Sportart, alte Sicherungen bleiben Tischtennis', function (): void {
    apiFehler(fn() => neuesTurnier(schachPayload(1), 1));
    apiFehler(fn() => neuesTurnier(schachPayload(33), 1));
    apiFehler(fn() => neuesTurnier(['sportart' => 'schach'] + payload(5), 1));
    apiFehler(fn() => neuesTurnier(['modus' => 'ko'] + schachPayload(10), 1));
    apiFehler(fn() => neuesTurnier(['sportart' => 'unbekannt'] + payload(5), 1));
    $doppelt = schachPayload(10); $doppelt['teilnehmer'][1] = $doppelt['teilnehmer'][0];
    apiFehler(fn() => neuesTurnier($doppelt, 1));
    $alt = neuesTurnier(payload(5), 1); unset($alt['sportart']);
    $alt = turnierErgebnis($alt, 'r1-s1', ['punkteA' => 2, 'punkteB' => 1]);
    $importiert = importiertesTurnier(['format' => 'turnierverwaltung-backup', 'turnier' => $alt], 2);
    gleich('tischtennis', $importiert['sportart']);
    gleich($alt['runden'], $importiert['runden']);
});

test('Hin- und Rückspiel erzeugt jede Paarung zweimal mit vertauschten Farben', function (): void {
    for ($n = 2; $n <= 32; $n++) {
        $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload($n), 1); $paare = [];
        foreach ($turnier['runden'] as $runde) foreach ($runde as $spiel) $paare[$spiel['a'] . '-' . $spiel['b']] = true;
        gleich($n * ($n - 1), count($paare));
        foreach ($turnier['teilnehmer'] as $a) foreach ($turnier['teilnehmer'] as $b) {
            if ($a['id'] !== $b['id']) wahr(isset($paare[$a['id'] . '-' . $b['id']]), 'Farbe oder Rückspiel fehlt.');
        }
    }
    apiFehler(fn() => neuesTurnier(['durchgaenge' => 3] + schachPayload(5), 1));
});

test('Matching findet die größtmögliche Einteilung auch mit ungeraden Kreisen', function (): void {
    mt_srand(20261017);
    for ($versuch = 0; $versuch < 500; $versuch++) {
        $n = 2 + $versuch % 9; $graph = array_fill(0, $n, []);
        for ($a = 0; $a < $n; $a++) for ($b = $a + 1; $b < $n; $b++) if (mt_rand(0, 99) < $versuch % 101) {
            $graph[$a][] = $b; $graph[$b][] = $a;
        }
        $memo = [];
        $exakt = function (int $maske) use (&$exakt, &$memo, $graph, $n): int {
            if (!$maske) return 0;
            if (isset($memo[$maske])) return $memo[$maske];
            $a = 0; while (!(($maske >> $a) & 1)) $a++;
            $rest = $maske & ~(1 << $a); $maximum = $exakt($rest);
            foreach ($graph[$a] as $b) if (($rest >> $b) & 1) $maximum = max($maximum, 1 + $exakt($rest & ~(1 << $b)));
            return $memo[$maske] = $maximum;
        };
        $matching = schachMatching($graph); $anzahl = 0;
        foreach ($matching as $a => $b) if ($b !== -1) {
            wahr($a !== $b && in_array($b, $graph[$a], true), 'Ungültige Kante im Matching.');
            gleich($a, $matching[$b]); $anzahl++;
        }
        gleich($exakt((1 << $n) - 1), intdiv($anzahl, 2), "Matching bei Versuch $versuch");
    }
});

test('Auslosung teilt für 2 bis 32 Anwesende alle ein und bildet genau eine Dreiergruppe bei ungerader Anzahl', function (): void {
    for ($n = 2; $n <= 32; $n++) {
        $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload($n), 1);
        $turnier = schachAuslosen($turnier, ['anwesend' => range(1, $n), 'datum' => '2026-10-23']);
        $tag = $turnier['spieltage'][0]; $verteilt = []; $spielIds = []; $dreier = 0;
        $nachId = array_column(array_merge(...$turnier['runden']), null, 'id');
        foreach ($tag['gruppen'] as $gruppe) {
            foreach ($gruppe['spieler'] as $id) { wahr(!isset($verteilt[$id]), 'Spieler in mehreren Gruppen.'); $verteilt[$id] = true; }
            gleich([], $gruppe['freiePaarungen']);
            gleich(2, count($gruppe['spiele']));
            foreach ($gruppe['spiele'] as $id) { wahr(!isset($spielIds[$id]), 'Partie doppelt ausgelost.'); $spielIds[$id] = true; gleich('offen', $nachId[$id]['status']); }
            if ($gruppe['typ'] === 'dreier') {
                $dreier++; gleich($tag['zentrum'], $gruppe['spieler'][0]); $gegner = [];
                foreach ($gruppe['spiele'] as $id) {
                    $spiel = $nachId[$id]; wahr($spiel['a'] === $tag['zentrum'] || $spiel['b'] === $tag['zentrum'], 'Zentrum fehlt.');
                    $gegner[] = $spiel['a'] === $tag['zentrum'] ? $spiel['b'] : $spiel['a'];
                }
                gleich(2, count(array_unique($gegner)));
            }
        }
        gleich($n, count($verteilt)); gleich($n % 2, $dreier);
        gleich($tag, schachSpieltagePruefen($turnier, [$tag])[0]);
    }
});

test('Spieltage mit nur einer Partie verteilen sich gleichmäßig auf alle Spieler', function (): void {
    foreach ([5, 7, 9] as $n) for ($wiederholung = 0; $wiederholung < 20; $wiederholung++) {
        $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload($n), 1);
        for ($i = 0; $i < $n; $i++) {
            $turnier = schachSpieltagBeenden(schachAuslosen($turnier, ['anwesend' => range(1, $n), 'datum' => '2026-10-23']));
            $zaehler = schachEinzeltage($turnier, $turnier['spieltage'], range(1, $n));
            wahr(max($zaehler) - min($zaehler) <= 1, "Ungleiche Verteilung bei $n Spielern nach Spieltag " . ($i + 1));
        }
    }
});

test('Wer schon nur eine Partie hatte, spielt nicht wieder in der Dreiergruppe, solange es anders geht', function (): void {
    for ($wiederholung = 0; $wiederholung < 30; $wiederholung++) {
        $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload(7), 1);
        $turnier = schachAuslosen($turnier, ['anwesend' => range(1, 7), 'datum' => '2026-10-21']);
        $dreier = array_values(array_filter($turnier['spieltage'][0]['gruppen'], fn(array $g): bool => $g['typ'] === 'dreier'))[0];
        $einzeln = array_slice($dreier['spieler'], 1);
        $turnier = schachSpieltagBeenden($turnier);
        $turnier = schachAuslosen($turnier, ['anwesend' => range(1, 7), 'datum' => '2026-10-28']);
        $dreier = array_values(array_filter($turnier['spieltage'][1]['gruppen'], fn(array $g): bool => $g['typ'] === 'dreier'))[0];
        gleich([], array_intersect($einzeln, array_slice($dreier['spieler'], 1)), 'Spieler erneut mit nur einer Partie.');
    }
});

test('Ein Paar mit nur noch einer offenen Partie trifft möglichst niemanden, der schon nur eine Partie hatte', function (): void {
    $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload(4), 1);
    $spiele = array_merge(...$turnier['runden']);
    // Zwischen 1 und 2 ist nur noch das Rückspiel offen.
    foreach ($turnier['runden'] as $r => $runde) foreach ($runde as $s => $spiel) {
        if (schachPaarSchluessel($spiel['a'], $spiel['b']) === '1-2' && $spiel === array_values(array_filter($spiele, fn($x) => schachPaarSchluessel($x['a'], $x['b']) === '1-2'))[0]) {
            $turnier['runden'][$r][$s] = ['status' => 'fertig', 'punkteA' => 1, 'punkteB' => 0, 'sieger' => $spiel['a']] + $spiel;
        }
    }
    // Spieler 1 hatte schon einmal nur eine Partie.
    $turnier['spieltage'] = [['id' => 'alt', 'datum' => '2026-10-14', 'status' => 'beendet', 'anwesend' => [1, 2, 3], 'zentrum' => 3,
        'gruppen' => [['typ' => 'dreier', 'spieler' => [3, 1, 2], 'spiele' => [], 'freiePaarungen' => []]], 'freiePartien' => false]];
    gleich([1 => 1, 2 => 1, 3 => 0, 4 => 0], schachEinzeltage($turnier, $turnier['spieltage'], [1, 2, 3, 4]));
    for ($wiederholung = 0; $wiederholung < 30; $wiederholung++) {
        $neu = schachAuslosen($turnier, ['anwesend' => [1, 2, 3, 4], 'datum' => '2026-10-21']);
        foreach ($neu['spieltage'][1]['gruppen'] as $gruppe) gleich(2, count($gruppe['spiele']), 'Paar 1–2 hätte nur eine Partie.');
    }
    // Geht es nicht anders, wird trotzdem ausgelost.
    $neu = schachAuslosen($turnier, ['anwesend' => [1, 2], 'datum' => '2026-10-21']);
    gleich(1, count($neu['spieltage'][1]['gruppen'][0]['spiele']));
});

test('Abgeschlossene Begegnungen bleiben unverändert und freie Partien benötigen eine ausdrückliche Auswahl', function (): void {
    $turnier = neuesTurnier(['durchgaenge' => 2] + schachPayload(4), 1);
    foreach ($turnier['runden'] as $runde) foreach ($runde as $spiel) {
        if (schachPaarSchluessel($spiel['a'], $spiel['b']) !== '1-2') $turnier = turnierErgebnis($turnier, $spiel['id'], ['punkteA' => 1, 'punkteB' => 0]);
    }
    $payload = ['anwesend' => [1, 2, 3, 4], 'datum' => '2026-10-23'];
    $teilweise = schachAuslosen($turnier, $payload);
    gleich([3, 4], $teilweise['spieltage'][0]['pausierend']);
    gleich($payload['anwesend'], $teilweise['spieltage'][0]['anwesend']);
    gleich($teilweise['spieltage'], schachSpieltagePruefen($teilweise, $teilweise['spieltage']));
    $neu = schachAuslosen($turnier, $payload + ['freiePartien' => true]);
    gleich($turnier['runden'], $neu['runden']);
    $freie = array_merge(...array_column($neu['spieltage'][0]['gruppen'], 'freiePaarungen'));
    wahr(count($freie) >= 1, 'Freie Partie nicht gekennzeichnet.');
    foreach ($neu['spieltage'][0]['gruppen'] as $gruppe) foreach ($gruppe['spiele'] as $id) {
        $spiel = array_column(array_merge(...$turnier['runden']), null, 'id')[$id]; gleich('offen', $spiel['status']);
    }
    gleich($neu['spieltage'], schachSpieltagePruefen($neu, $neu['spieltage']));
});

test('Spieltag schützt begonnene Auslosungen, validiert Anwesenheit und erhält Sicherungen', function (): void {
    $basis = neuesTurnier(['durchgaenge' => 2] + schachPayload(6), 1);
    foreach ([[1], [1, 1], [1, 99], [1, '2']] as $anwesend) apiFehler(fn() => schachAuslosen($basis, ['anwesend' => $anwesend, 'datum' => '2026-10-23']));
    apiFehler(fn() => schachAuslosen($basis, ['anwesend' => [1, 2], 'datum' => '2026-02-30']));
    $turnier = schachAuslosen($basis, ['anwesend' => [2, 4, 6], 'datum' => '2026-10-23']);
    $turnier = schachAuslosen($turnier, ['anwesend' => [1, 2, 3], 'datum' => '2026-10-23']);
    gleich(1, count($turnier['spieltage']));
    $spielId = $turnier['spieltage'][0]['gruppen'][0]['spiele'][0];
    $turnier = turnierErgebnis($turnier, $spielId, ['punkteA' => 0.5, 'punkteB' => 0.5]);
    apiFehler(fn() => schachAuslosen($turnier, ['anwesend' => [1, 2, 3], 'datum' => '2026-10-23']));
    $turnier = schachSpieltagBeenden($turnier);
    $turnier = schachAuslosen($turnier, ['anwesend' => [1, 2, 3], 'datum' => '2026-10-30']);
    foreach ($turnier['spieltage'][1]['gruppen'] as $gruppe) wahr(!in_array($spielId, $gruppe['spiele'], true), 'Gespielte Partie erneut ausgelost.');
    $import = importiertesTurnier(['format' => 'turnierverwaltung-backup', 'turnier' => $turnier], 9);
    gleich($turnier['spieltage'], $import['spieltage']); gleich($turnier['runden'], $import['runden']);
    $kaputt = $turnier['spieltage']; $kaputt[0]['gruppen'][0]['spiele'][0] = 'fremde-partie';
    apiFehler(fn() => schachSpieltagePruefen($turnier, $kaputt));
    $kaputt = $turnier['spieltage']; $kaputt[0]['gruppen'][0]['spieler'][0] = 99;
    apiFehler(fn() => schachSpieltagePruefen($turnier, $kaputt));
});

test('Echte Saison 2026/27 erhält 24 historische Partien ohne erfundene Einzelresultate', function (): void {
    define('SCHACH_SAISON_NUR_FUNKTIONEN', true);
    require dirname(__DIR__, 2) . '/scripts/schach-2026-27-anlegen.php';
    $turnier = schachSaison2026(4);
    $spiele = array_merge(...$turnier['runden']);
    gleich(11, count($turnier['teilnehmer'])); gleich(110, count($spiele));
    gleich(24, count(array_filter($spiele, fn($s) => $s['status'] === 'fertig')));
    foreach ($spiele as $s) if (isset($s['altErgebnis'])) { gleich(null, $s['punkteA']); gleich(null, $s['sieger']); }
    $import = importiertesTurnier(['format' => 'turnierverwaltung-backup', 'turnier' => $turnier], 4);
    gleich($turnier, $import);
    foreach ($import['altErgebnisse'] as $alt) gleich(true, $alt['keineDoppelRemis']);
    gleich(['2026-10-02', '2026-10-09', '2026-10-16'], array_column($import['historischeSpieltage'], 'datum'));
    gleich([4, 3, 5], array_map(fn($tag) => count($tag['paarungen']), $import['historischeSpieltage']));
    gleich([false, true, true], array_column($import['historischeSpieltage'], 'anwesenheitVollstaendig'));
    gleich(range(1, 11), $import['historischeSpieltage'][2]['anwesend']);
    $kaputt = $turnier['historischeSpieltage']; $kaputt[1]['paarungen'][] = '1-6';
    apiFehler(fn() => schachHistorischeSpieltagePruefen($turnier, $kaputt));
    $kaputt = $turnier['historischeSpieltage']; $kaputt[0]['paarungen'][] = '1-11';
    apiFehler(fn() => schachHistorischeSpieltagePruefen($turnier, $kaputt));
    $kaputt = $turnier['historischeSpieltage']; $kaputt[0]['anwesend'] = [1, 2];
    apiFehler(fn() => schachHistorischeSpieltagePruefen($turnier, $kaputt));
    $kaputt = $turnier['historischeSpieltage']; $kaputt[0]['datum'] = '2026-02-30';
    apiFehler(fn() => schachHistorischeSpieltagePruefen($turnier, $kaputt));
    $kaputt = $turnier['historischeSpieltage']; $kaputt[0]['quellen'][0]['url'] = 'javascript:alert(1)';
    apiFehler(fn() => schachHistorischeSpieltagePruefen($turnier, $kaputt));
    $falscheWertung = $turnier['altErgebnisse']; $falscheWertung[0]['keineDoppelRemis'] = 'ja';
    apiFehler(fn() => schachAltErgebnisse($turnier, $falscheWertung));
    $fertig = array_values(array_filter($spiele, fn($s) => isset($s['altErgebnis'])))[0];
    apiFehler(fn() => turnierErgebnis($turnier, $fertig['id'], ['punkteA' => 1, 'punkteB' => 0]));
    apiFehler(fn() => schachAltErgebnisse($turnier, [$turnier['altErgebnisse'][0], $turnier['altErgebnisse'][0]]));
    $falsch = $turnier['altErgebnisse']; $falsch[0]['punkteA'] = 1;
    apiFehler(fn() => schachAltErgebnisse($turnier, $falsch));
    for ($i = 0; $i < 10; $i++) {
        $tag = schachAuslosen($turnier, ['anwesend' => range(1, 11), 'datum' => '2026-10-23', 'freiePartien' => true]);
        foreach (end($tag['spieltage'])['gruppen'] as $gruppe) foreach ($gruppe['spiele'] as $id) {
            $s = array_values(array_filter($spiele, fn($s) => $s['id'] === $id))[0];
            wahr(!isset($s['altErgebnis']), 'Historische Paarung erneut ausgelost');
        }
    }
});

test('Kompakte Speicherung lässt leere Satzlisten weg und erhält den Turnierinhalt', function (): void {
    foreach ([neuesTurnier(payload(5), 1), neuesTurnier(payload(5, 'ko'), 2), neuesTurnier(schachPayload(3), 3)] as $turnier) {
        $original = $turnier;
        $kompakt = turnierSpeicherform($turnier);
        foreach ($kompakt['runden'] as $runde) foreach ($runde as $spiel) {
            wahr(!array_key_exists('saetze', $spiel), 'Leere Satzliste darf nicht gespeichert werden.');
        }
        $geladen = turnierAusSpeicherform(json_decode(jsonKompakt($kompakt), true, 512, JSON_THROW_ON_ERROR));
        wahr($turnier == $geladen, 'Kompaktes JSON muss denselben Turnierinhalt ergeben.');
        gleich($original, $turnier);
        gleich($turnier, turnierAusSpeicherform($turnier));
        gleich($kompakt, turnierSpeicherform($geladen));
    }
    gleich(null, turnierSpeicherform(null));
    gleich(null, turnierAusSpeicherform(null));
});

test('Kompakte Speicherung erhält erfasste Satzpunkte und lässt sich wieder importieren', function (): void {
    $turnier = neuesTurnier(payload(5), 1);
    $saetze = [['a' => 11, 'b' => 9], ['a' => 8, 'b' => 11], ['a' => 12, 'b' => 10]];
    $turnier = turnierErgebnis($turnier, 'r1-s1', ['saetze' => $saetze]);
    $kompakt = turnierSpeicherform($turnier);
    gleich($saetze, $kompakt['runden'][0][0]['saetze']);
    wahr(!array_key_exists('saetze', $kompakt['runden'][0][1]), 'Offenes Spiel braucht keine Satzliste.');
    wahr($turnier == turnierAusSpeicherform($kompakt), 'Satzpunkte müssen das Laden unverändert überstehen.');
    gleich($turnier, importiertesTurnier(['format' => 'turnierverwaltung-backup', 'turnier' => $kompakt], 1));
});

test('Pausen erhalten Anwesenheit und erlauben maximale Paare oder Dreiergruppen', function (): void {
    foreach ([
        [9, ['2-3', '4-5', '6-7', '8-9'], 8],
        [4, ['1-2', '1-3'], 3],
        [6, ['1-2', '1-3', '1-4', '1-5', '1-6'], 3],
        [5, ['1-2', '3-4'], 4],
    ] as [$n, $offenePaare, $anzahl]) {
        $basis = neuesTurnier(['durchgaenge' => 2] + schachPayload($n), 1);
        foreach ($basis['runden'] as $runde) foreach ($runde as $spiel) {
            if (!in_array(schachPaarSchluessel($spiel['a'], $spiel['b']), $offenePaare, true)) {
                $basis = turnierErgebnis($basis, $spiel['id'], ['punkteA' => 1, 'punkteB' => 0]);
            }
        }
        for ($lauf = 0; $lauf < 10; $lauf++) {
            $neu = schachAuslosen($basis, ['anwesend' => range(1, $n), 'datum' => '2026-11-28']);
            $tag = $neu['spieltage'][0];
            gleich(range(1, $n), $tag['anwesend']);
            $spieler = array_merge(...array_column($tag['gruppen'], 'spieler'));
            gleich($anzahl, count($spieler));
            gleich($anzahl, count(array_unique($spieler)));
            gleich($n - $anzahl, count($tag['pausierend']));
            gleich($basis['runden'], $neu['runden']);
            gleich($neu['spieltage'], schachSpieltagePruefen($neu, $neu['spieltage']));
            gleich($neu, importiertesTurnier(['format' => 'turnierverwaltung-backup', 'turnier' => $neu], 1));
            $kaputt = $neu['spieltage']; $kaputt[0]['pausierend'][] = $spieler[0];
            apiFehler(fn() => schachSpieltagePruefen($neu, $kaputt));
        }
        apiFehler(fn() => schachAuslosen($basis, ['anwesend' => [$n - 1, $n], 'datum' => '2026-11-28', 'paarungen' => []]));
    }
    $basis = neuesTurnier(schachPayload(3), 1);
    foreach ($basis['runden'] as $runde) foreach ($runde as $spiel) {
        if ($spiel['status'] === 'offen' && schachPaarSchluessel($spiel['a'], $spiel['b']) === '1-2') $basis = turnierErgebnis($basis, $spiel['id'], ['punkteA' => 1, 'punkteB' => 0]);
    }
    apiFehler(fn() => schachAuslosen($basis, ['anwesend' => [1, 2], 'datum' => '2026-11-28']));
    // Offen sind nur 1-2, 1-3 und 1-4: Je Spieltag pausiert einer von 2, 3, 4, und zwar reihum.
    for ($lauf = 0; $lauf < 10; $lauf++) {
        $stern = neuesTurnier(schachPayload(4), 1);
        foreach ($stern['runden'] as $runde) foreach ($runde as $spiel) {
            if ($spiel['a'] !== 1 && $spiel['b'] !== 1) $stern = turnierErgebnis($stern, $spiel['id'], ['punkteA' => 1, 'punkteB' => 0]);
        }
        $pausen = [];
        for ($tag = 0; $tag < 3; $tag++) {
            $stern = schachSpieltagBeenden(schachAuslosen($stern, ['anwesend' => [1, 2, 3, 4], 'datum' => '2026-11-28']));
            $pausen = [...$pausen, ...$stern['spieltage'][$tag]['pausierend']];
            gleich(1, $stern['spieltage'][$tag]['zentrum']);
        }
        sort($pausen);
        gleich([2, 3, 4], $pausen);
    }
    // Ohne Pausen wird keine leere Liste gespeichert; eine leere Liste beim Import fällt weg.
    $voll = schachAuslosen(neuesTurnier(schachPayload(4), 1), ['anwesend' => [1, 2, 3, 4], 'datum' => '2026-11-28']);
    wahr(!array_key_exists('pausierend', $voll['spieltage'][0]), 'Leere Pausenliste gespeichert.');
    $mitLeer = $voll['spieltage']; $mitLeer[0]['pausierend'] = [];
    gleich($voll['spieltage'], schachSpieltagePruefen($voll, $mitLeer));
    // Händisch nicht eingeteilte Anwesende pausieren, auch bei gerader Anwesenheit mit Dreiergruppe.
    $manuell = schachAuslosen(neuesTurnier(schachPayload(4), 1), ['anwesend' => [1, 2, 3, 4], 'datum' => '2026-11-28', 'paarungen' => [[1, 2, 3]]]);
    $tag = $manuell['spieltage'][0];
    gleich([1, [4]], [$tag['zentrum'], $tag['pausierend']]);
    gleich($manuell['spieltage'], schachSpieltagePruefen($manuell, $manuell['spieltage']));
});

$fehler = 0;
foreach ($tests as $name => $test) {
    try { $test(); echo "OK  $name\n"; }
    catch (Throwable $error) { $fehler++; fwrite(STDERR, "FEHLER  $name\n  {$error->getMessage()}\n"); }
}
echo count($tests) . " PHP-Tests, $fehler Fehler\n";
exit($fehler === 0 ? 0 : 1);
