"""Terms a public username may not contain (#191), and approved exceptions.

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
* The rule applies when a username is saved. A change here does not rename
  anyone; an existing username stays until its owner changes it.

History:

1. 2026-12-09: initial list (#191).
"""

VERSION = 1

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
