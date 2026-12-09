// SPDX-License-Identifier: GPL-3.0-or-later

// Messages of the storage layer in Norwegian Bokmål (namespace "storage"). Keys
// must match en.ts; `pnpm check` compares them.

export default {
  "notice.file-unreadable":
    "«{name}» kunne ikke leses. Kanskje fila er flyttet, eller Galatsa ikke har lov til å åpne den.",
  "notice.file-not-galatsa": "«{name}» er ikke en Galatsa-presentasjon.",
  "notice.file-damaged":
    "«{name}» er skadet og kan ikke åpnes. Det kan skje hvis lagringen ble avbrutt, eller hvis fila ikke ble kopiert helt.",
  "notice.file-newer-version":
    "«{name}» er laget med en nyere versjon av Galatsa. Oppdater Galatsa for å åpne den.",
  "notice.file-too-large": "«{name}» er for stor til at Galatsa kan åpne den.",
  "notice.file-unsupported":
    "«{name}» bruker noe Galatsa ikke støtter, for eksempel kryptering.",
  "notice.stored-damaged":
    "Kopien Galatsa tok vare på av denne presentasjonen, er skadet og kan ikke åpnes.",
  "notice.stored-missing": "Galatsa har ikke lenger noen kopi av denne presentasjonen.",
  "notice.storage-unavailable":
    "Galatsa får ikke brukt lageret i nettleseren. Arbeidet ditt blir ikke lagret automatisk.",
  "notice.open-cancelled":
    "Åpningen av «{name}» ble avbrutt. Ingenting av den er tatt vare på, og fila er uendret.",
  "notice.open-storage-full":
    "«{name}» kunne ikke åpnes: det er ikke plass til bildefilene og mediefilene i den i lageret. Fila er uendret. Frigjør plass og prøv igjen.",
  "notice.open-storage-failed":
    "«{name}» kunne ikke åpnes, fordi Galatsa ikke fikk lagt bildefilene og mediefilene i den i lageret. Fila er uendret. Prøv igjen.",
  "notice.restored-previous-copy":
    "Den siste kopien Galatsa tok vare på, var skadet. Arbeidet ditt er hentet fra kopien før den, med endringene som er gjort siden.",
  "notice.changes-lost":
    "{count, plural, one {Én lagret endring var skadet og kunne ikke hentes tilbake.} other {# lagrede endringer var skadet og kunne ikke hentes tilbake.}}",
  "notice.changes-incomplete":
    "Noen endringer kunne ikke vises, fordi endringer de bygger på, mangler.",
  "notice.merge-identity-lost":
    "Denne presentasjonen kan ikke lenger slås sammen med andre kopier av den. Du kan fortsatt hente innhold fra en annen kopi.",
  "notice.file-upgraded":
    "Fila var laget med en eldre versjon av Galatsa og er oppdatert.",
  "notice.document-recovered":
    "En del av fila var skadet. Presentasjonen er hentet tilbake fra redigeringshistorikken.",
  "notice.content-quarantined":
    "Presentasjonen har innhold som denne versjonen av Galatsa ikke viser. Det blir tatt vare på som det er.",
  "notice.assets-damaged":
    "{count, plural, one {Én bildefil eller mediefil er skadet og vises som manglende.} other {# bildefiler eller mediefiler er skadet og vises som manglende.}}",
  "notice.assets-missing":
    "{count, plural, one {Én bildefil eller mediefil mangler.} other {# bildefiler eller mediefiler mangler.}}",
  "notice.autosave-failed":
    "De siste endringene dine kunne ikke lagres. Galatsa prøver igjen. Ikke lukk vinduet før denne meldingen er borte.",
  "notice.storage-full":
    "Lageret er fullt, så Galatsa kan ikke lagre endringene dine automatisk. Du kan arbeide videre og lagre presentasjonen som fil. Frigjør plass for å slå på automatisk lagring igjen.",
  "notice.autosave-newer-version":
    "Noen redigerer denne presentasjonen med en nyere versjon av Galatsa. Denne versjonen kan ikke lenger lagre den.",
  "notice.save-failed": "«{name}» kunne ikke lagres. Fila du hadde, er uendret.",
  "notice.save-verify-failed":
    "«{name}» ble lagret, men da den ble lest tilbake, var innholdet et annet. Lagre igjen, eller velg et annet sted.",
  "notice.save-downloaded":
    "«{name}» er gitt til nettleseren som en nedlasting. Galatsa kan ikke kontrollere at den kom fram, så presentasjonen regnes fortsatt som ikke lagret i fil. Se etter i mappa for nedlastinger.",
  "notice.save-download-failed":
    "Nedlastingen av «{name}» kunne ikke startes. Arbeidet ditt er fortsatt tatt vare på i Galatsa.",
  "notice.save-too-large":
    "Presentasjonen kan ikke lagres som fil: selve dokumentet, eller antallet filer i den, er større enn Galatsa kan åpne igjen.",
  "notice.save-newer-version":
    "Denne presentasjonen trenger en nyere versjon av Galatsa, så denne versjonen kan ikke lagre den.",
  "notice.save-no-merge-state":
    "Fila ble lagret, men uten historikken som gjør at den kan slås sammen med andre kopier.",
  "notice.save-without-previews":
    "Fila ble lagret uten de små kopiene av bildefilene, fordi den ville fått for mange deler med dem. Den åpnes litt langsommere; ingenting av presentasjonen mangler.",
  "notice.save-assets-left-out":
    "{count, plural, one {Fila ble lagret uten «{name}», fordi Galatsa ikke lenger har den, eller den var skadet.} other {Fila ble lagret uten disse filene, fordi Galatsa ikke lenger har dem, eller de var skadet: {name}.}}",
  "notice.save-out-of-memory":
    "«{name}» kunne ikke lagres, fordi maskina ikke hadde nok minne til det. Fila du hadde, er uendret, og arbeidet ditt er tatt vare på i Galatsa. Lukk andre programmer og prøv igjen.",
  "notice.save-cancelled":
    "Lagringen av «{name}» ble avbrutt. Fila du hadde, er uendret, og arbeidet ditt er tatt vare på i Galatsa.",
  "notice.save-file-system-limit":
    "«{name}» kunne ikke lagres der: fila er 4 GB eller større, og filsystemet der tar ikke så store filer. Minnepinner og minnekort er ofte formatert som FAT32, som tar filer opptil 4 GB. Fila du hadde, er uendret. Lagre et annet sted, for eksempel på maskinas egen disk.",
  "notice.save-store-no-answer":
    "Fila ble ikke lagret, fordi lageret i Galatsa ikke svarte i tide da «{name}» skulle hentes. Fila du hadde, er uendret, og arbeidet ditt er tatt vare på i Galatsa. Prøv å lagre igjen om litt.",
  "notice.save-large-file":
    "«{name}» er 4 GB eller større. Minnepinner og minnekort formatert som FAT32 tar ikke så store filer. Skal du flytte den på en minnepinne, må pinnen være formatert som exFAT eller NTFS.",
  "notice.save-media-folder-unavailable":
    "Mappa «{name}» ved siden av fila kunne ikke lages eller skrives til. Ingenting er endret: presentasjonen er fortsatt én fil med alt i.",
  "notice.save-media-in-file":
    "Mappa «{name}» var ikke tilgjengelig, eller noen mediefiler kunne ikke skrives dit. Fila ble lagret med alle henvisningene, og de nye mediefilene ble lagt i selve fila. De flyttes til mappa neste gang du lagrer og den er der.",
  "notice.save-media-missing":
    "{count, plural, one {Fila ble ikke skrevet, fordi denne mediefila mangler eller er skadet: {name}.} other {Fila ble ikke skrevet, fordi disse mediefilene mangler eller er skadet: {name}.}} Pek ut mappa med mediefilene, eller velg å fortsette uten dem.",
  "notice.media-checked": "Alle mediefilene i mappa er lest gjennom og er hele.",
  "notice.media-check-failed":
    "{count, plural, one {Denne mediefila i mappa er ikke hel og brukes ikke: {name}.} other {Disse mediefilene i mappa er ikke hele og brukes ikke: {name}.}} Der Galatsa hadde en hel kopi, er den skadde fila gitt navnet «.damaged» og den hele skrevet i stedet.",
  "notice.version-unreadable":
    "Denne utgaven av presentasjonen kunne ikke leses. Den kan være skadet. Presentasjonen er ikke endret.",
  "notice.version-not-saved":
    "Galatsa fikk ikke tatt vare på utgaven. Presentasjonen er ikke endret.",
  "recovery.heading": "Ulagret arbeid",
  "recovery.offer":
    "«{title}» ble ikke lukket som vanlig. Siste endring ble gjort {when, date, medium} klokka {when, time, short}. Vil du fortsette der du slapp?",
  "recovery.untitled": "Presentasjon uten navn",
  "recovery.restore": "Hent tilbake",
  "recovery.later": "Ikke nå",
  "recovery.dismiss": "Behold, men ikke spør igjen",
  "recovery.dismiss.detail":
    "«{title}» blir liggende i Galatsas liste over presentasjoner med arbeidet som er hentet tilbake, og du blir ikke spurt om den igjen.",
  "recovery.discardChanges": "Forkast endringene",
  "recovery.discardChanges.detail":
    "Endringene som er gjort etter at «{name}» sist ble lagret, {when, date, medium} klokka {when, time, short}, går tapt. Galatsa åpner fila slik den var da. Nedlastinger etter det regnes ikke som lagring.",
  "recovery.delete": "Slett presentasjonen",
  "recovery.delete.detail":
    "«{title}» er aldri lagret som fil. Å slette den fjerner hele presentasjonen fra Galatsa, ikke bare de siste endringene. Dette kan ikke angres.",
  "lastGood.offer":
    "Galatsa tok vare på en kopi av «{name}» fra {when, date, medium} klokka {when, time, short}. Vil du åpne kopien?",
  "lastGood.open": "Åpne kopien",
  "status.saving": "Lagrer …",
  "status.saved": "Lagret {when, time, short}",
  "status.unsavedToFile": "Endringer som ikke er lagret i fila",
  "status.failed": "Ikke lagret",
  "media.missing":
    "{count, plural, one {Én mediefil mangler: {name}.} other {{count} mediefiler mangler: {name}.}} Galatsa lette i mappa «{folder}» ved siden av presentasjonsfila. Presentasjonen viser stillbilder der de mangler.",
  "media.notReached":
    "Galatsa når ikke mappa «{folder}» med mediefilene til denne presentasjonen. Presentasjonen viser stillbilder der de mangler.",
  "media.damaged":
    "{count, plural, one {Denne mediefila i mappa «{folder}» har feil størrelse eller innhold og brukes ikke: {name}.} other {Disse mediefilene i mappa «{folder}» har feil størrelse eller innhold og brukes ikke: {name}.}}",
  "media.pointOut": "Pek ut mappa",
  "media.grantAccess": "Gi tilgang til mappa",
  "media.check": "Kontroller mediene",
  "media.checked": "Alle mediefilene i mappa er hele.",
};
