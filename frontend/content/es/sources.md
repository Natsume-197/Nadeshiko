---
title: "Fuentes"
description: "Los diccionarios y datos lingüísticos que hay detrás de las tarjetas de palabras y el análisis de frases de Nadeshiko, y sus licencias."
---

# Fuentes

**Última actualización: 29 de diciembre de 2026**

Las tarjetas de palabras y el análisis de frases de Nadeshiko se basan en datos lingüísticos abiertos. Esta página los reconoce.

## Diccionario

Este sitio usa los archivos de diccionario [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project), [JMnedict](https://www.edrdg.org/enamdict/enamdict_doc.html) y [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project). Estos archivos son propiedad del [Electronic Dictionary Research and Development Group](https://www.edrdg.org/) y se usan conforme a la [licencia](https://www.edrdg.org/edrdg/licence.html) del Grupo.

Los datos de diccionario que se muestran en este sitio, y cualquier dato derivado de ellos que exportes (por ejemplo, a Anki), están disponibles bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).

## Análisis de frases

Las frases se dividen en palabras con [Sudachi](https://github.com/WorksApplications/Sudachi) y su diccionario, de Works Applications, bajo la licencia Apache 2.0.

Sudachi también lee un diccionario de usuario con palabras y expresiones de JMdict (para que あけましておめでとうございます o 気がついてる sigan siendo una sola palabra), creado por [Jiten](https://jiten.moe) a partir de JMdict, bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).

Cuando una frase escribe un verbo en kana, la palabra que es tras un sustantivo y una partícula dados (ピアノをひいた es 弾く, no 引く) sale de los propios subtítulos de Nadeshiko y de la tabla de colocaciones sustantivo–verbo de [Jiten](https://jiten.moe), bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).

## Tarjetas de palabras

Las tarjetas de palabras de Nadeshiko usan, además de JMdict y JMnedict:

- **Furigana:** [JmdictFurigana](https://github.com/Doublevil/JmdictFurigana), de Doublevil, bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).
- **Acento tonal:** [UniDic](https://clrd.ninjal.ac.jp/unidic/), del Instituto Nacional de Lengua y Lingüística Japonesa (NINJAL), bajo la licencia BSD modificada. Donde UniDic no lo tiene, sobre todo en palabras compuestas: [Kanjium](https://github.com/mifunetoshiro/kanjium), bajo la licencia Creative Commons Atribución-CompartirIgual 4.0. «The pitch accent notation, verb particle data, phonetics, homonyms and other additions or modifications to EDICT, KANJIDIC or KRADFILE were provided by Uros O. through his free database.»
- **Audio de palabras:** VOICEVOX:四国めたん. Las grabaciones ▶ de cada patrón de acento en la tarjeta de palabra se sintetizan con [VOICEVOX](https://voicevox.hiroshiba.jp/) y la voz 四国めたん, según los [términos de uso de la voz](https://zunko.jp/con_ongen_kiyaku.html).
- **Kanji:** lecturas, significados, número de trazos y curso escolar de KANJIDIC2 (arriba). Las partes de cada kanji vienen de [KRADFILE](https://www.edrdg.org/krad/kradinf.html), de Michael Raine, James Breen y el EDRDG, bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es). El orden de trazos viene de [KanjiVG](https://kanjivg.tagaini.net), copyright de Ulrich Apel, bajo la [licencia Creative Commons Atribución-CompartirIgual 3.0](https://creativecommons.org/licenses/by-sa/3.0/deed.es). Los nombres y significados de los radicales vienen de [Kanji alive](https://kanjialive.com), bajo la [licencia Creative Commons Atribución 4.0](https://creativecommons.org/licenses/by/4.0/deed.es). Los niveles del Kanji Kentei (漢検) vienen de [mimneko/kanji-data](https://github.com/mimneko/kanji-data), de dominio público (CC0), según el 漢検漢字辞典 oficial. Los niveles JLPT de los kanji son los de Jonathan Waller (abajo), convertidos por [davidluzgouveia/kanji-data](https://github.com/davidluzgouveia/kanji-data) bajo la licencia MIT. Las palabras de cada kanji, y la lectura que usa cada una, se ordenan por lo a menudo que aparecen en los subtítulos de Nadeshiko.
- **Niveles JLPT:** los [JLPT Resources](http://www.tanos.co.uk/jlpt/) de Jonathan Waller, bajo la licencia Creative Commons Atribución, asociados a las entradas de JMdict por [stephenmk/yomitan-jlpt-vocab](https://github.com/stephenmk/yomitan-jlpt-vocab) bajo la licencia Creative Commons Atribución-CompartirIgual 4.0. No existen listas oficiales de vocabulario del JLPT, así que estos niveles son estimaciones.
- **Primeras 1500 palabras:** una lista propia de Nadeshiko. Sus palabras y su orden salen de cuántas de nuestras escenas dicen cada palabra, de los niveles JLPT de arriba y de JMdict. La lista está bajo la [licencia Creative Commons Atribución-CompartirIgual 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.es).
