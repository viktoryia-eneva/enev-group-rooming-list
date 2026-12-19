"""Copied from Enev Group Management (backend/transliterate.py): keep the two the same."""
import re

# Официалната българска транслитерация (Закон за транслитерацията)
LETTERS = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l",
    "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s",
    "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts", "ч": "ch",
    "ш": "sh", "щ": "sht", "ъ": "a", "ь": "y", "ю": "yu", "я": "ya",
}


def _word(word: str) -> str:
    result = []

    for index, letter in enumerate(word):
        lower = letter.lower()
        latin = LETTERS.get(lower, letter)

        # „ия“ в края на думата става „ia“ (София -> Sofia)
        if lower == "я" and index == len(word) - 1 and index > 0 \
                and word[index - 1].lower() == "и":
            latin = "a"

        if letter != lower:
            latin = latin[:1].upper() + latin[1:]

        result.append(latin)

    latin_word = "".join(result)

    # Дума само с главни букви остава само с главни (ЖЕКОВА -> ZHEKOVA)
    if len(word) > 1 and word.isupper():
        latin_word = latin_word.upper()

    return latin_word


def to_latin(text: str) -> str:
    return re.sub(r"[А-Яа-яЁё]+", lambda match: _word(match.group()), text)
