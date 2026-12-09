"""Terms a username or display name may not contain (#191, #194), and exceptions.

``services.username_policy`` finds these anywhere in a username, including
through digit substitutions, repeated letters and digits inserted between
letters, so each entry must be distinctive enough to match inside longer
handles. A short term that also occurs in ordinary words or names is either
left out or paired with exceptions. Generic word lists are not used directly:
they are written for whole-word matching and would refuse many ordinary
handles here.

Maintenance:

* Bump ``VERSION`` in every change to this file, and add a line to the history
  below saying what changed and why.
* Add a term in lowercase letters only. Add a legitimate name or word it would
  otherwise refuse to ``EXCEPTIONS`` and to the fixtures in
  ``tests/test_username_terms.py``.
* Add an exception only for a demonstrated false positive. An exception is an
  exact spelling: it clears a match that lies wholly inside it and nothing
  else in the username.
* Display names (#194) use the terms and ``EXCEPTIONS`` with their spaces,
  periods, underscores and hyphens ignored, so a term can match across two
  words. Add an ordinary name that collides that way to
  ``DISPLAY_NAME_EXCEPTIONS`` (not ``EXCEPTIONS``): one name word, a space where
  the words meet, and only the letters of the other word that the match
  reaches, such as ``pooja p`` for Pooja Patel or ``t watson`` for Matt Watson.
  Add the full name to ``CROSS_WORD_NAMES`` in ``tests/test_username_terms.py``.
* The rule applies when a username or display name is saved. A change here
  does not rename anyone; an existing name stays until its owner changes it.

History:

1. 2026-12-09: initial list (#191).
2. 2026-12-09: ``DISPLAY_NAME_EXCEPTIONS`` for common first and last names
   whose join spells a term (#194). Terms and ``EXCEPTIONS`` unchanged.
"""

VERSION = 2

PROFANITY = (
    "arsehole",
    "asshole",
    "asswipe",
    "bastard",
    "bitch",
    "blowjob",
    "bollock",
    "cocksucker",
    "cunt",
    "dickhead",
    "dildo",
    "dumbass",
    "fatass",
    "fuck",
    "handjob",
    "jackass",
    "jizz",
    "piss",
    "pussy",
    "rimjob",
    "shit",
    "slut",
    "twat",
    "wank",
    "whore",
)

SLURS = (
    "beaner",
    "chingchong",
    "chink",
    "coon",
    "dyke",
    "fag",
    "golliwog",
    "gook",
    "jap",
    "junglebunny",
    "kaffir",
    "kike",
    "kyke",
    "nigga",
    "nigger",
    "paki",
    "porchmonkey",
    "raghead",
    "redskin",
    "retard",
    "shemale",
    "spic",
    "squaw",
    "towelhead",
    "tranny",
    "wetback",
    "zipperhead",
)

# Exact spellings that contain a term but are ordinary words or names.
EXCEPTIONS = (
    # chink, coon
    "chinkapin",
    "cocoon",
    "coonhound",
    "cooney",
    "raccoon",
    "racoon",
    "tycoon",
    # cunt
    "scunthorpe",
    # dyke
    "vandyke",
    # fag
    "fagan",
    "fager",
    "faggin",
    "fagin",
    # jap
    "japan",
    "jape",
    "japonica",
    # nigga, nigger
    "niggard",
    "snigger",
    # paki
    "pakistan",
    # piss
    "pissarro",
    # pussy
    "pussycat",
    "pussywillow",
    # retard
    "retardant",
    # shit
    "hoshitani",
    "kinoshita",
    "matsushita",
    "mishit",
    "morishita",
    "shiitake",
    "shital",
    "shitake",
    "shitanshu",
    "shitij",
    "shitzu",
    "takeshita",
    "yamashita",
    "yoshitaka",
    "yoshito",
    # spic
    "auspic",
    "conspic",
    "despic",
    "perspic",
    "spica",
    "spice",
    "spicy",
    # squaw
    "squawk",
    # wank
    "swank",
    "wankel",
)

# Names in a display name whose join with the next or previous word spells a
# term (#194). A space marks where the name must have a separator; everywhere
# else the letters must touch, so ``Pooja Patel`` is allowed and ``PoojaP`` is
# not. Each entry is one name word and the letters of the other word that the
# match reaches.
DISPLAY_NAME_EXCEPTIONS = (
    # coon: Marco Ong
    "marco on",
    "nico on",
    "rocco on",
    # dyke: Andy Kelly; Van Dyke is two words here
    "andy ke",
    "cindy ke",
    "van dyke",
    # gook: Diego Okafor
    "diego ok",
    "hugo ok",
    # jap: Pooja Patel, Raj Apte
    "anja p",
    "j apte",
    "ja apte",
    "katja p",
    "maja p",
    "pooja p",
    "puja p",
    "raja p",
    "sonja p",
    "tanja p",
    # kike: Nicki Kelly, Nick Ikeda
    "k ikeda",
    "ki ikeda",
    "nicki ke",
    "niki ke",
    "vicki ke",
    "yuki ke",
    # paki: Deepak Iyer, Deepak Kim
    "deepak i",
    "deepak ki",
    # retard: Pierre Tardif
    "re tardif",
    "rett tardif",
    # shit: Josh Ito, Chris Hitchcock
    "s hitchcock",
    "sh hitchcock",
    "sh ito",
    # slut: James Luther
    "s luther",
    "s lutz",
    # spic: Chris Pickett
    "s pickering",
    "s pickett",
    # twat: Matt Watson
    "t waters",
    "t watkins",
    "t watson",
    "t watts",
    # wank: Ewan Kim
    "ewan k",
    "rowan k",
)
