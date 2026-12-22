import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sanitizeInline, type P2PAgentType } from "./protocol";

const COMMAND_TITLE_RE = /^(?:\/(?:agentbridge:)?abg|\$abg|abg)\b/i;
const POLLUTED_TITLE_RE = /(?:📨|✅|\[房间|\[p2p|房间消息|房间协作指令|<channel\b|<task-notification\b|Operation stopped by hook)/i;

/**
 * Large curated pool of 260+ short, distinct, easy-to-pronounce English first names / callsigns
 * for auto-naming sessions when no explicit `--name` is provided.
 * Paired with `#01` / `#02` room numbers and room-level collision avoidance, sessions read cleanly
 * (`#01 Maya`, `#02 Felix`, `#03 Iris`) without dumping long directory paths or hex hashes.
 */
export const ENGLISH_AGENT_NAMES: readonly string[] = [
  "Aaron", "Abby", "Abel", "Ada", "Adam", "Adele", "Adrian", "Aiden", "Alan", "Alec",
  "Alex", "Alice", "Alma", "Alvin", "Amber", "Amos", "Amy", "Andre", "Andy", "Anya",
  "April", "Aria", "Ariel", "Arlo", "Arthur", "Asher", "Astrid", "Atlas", "Audrey", "Austin",
  "Ava", "Axel", "Bailey", "Beau", "Beck", "Bella", "Ben", "Bettie", "Bianca", "Blair",
  "Blake", "Bodie", "Bonnie", "Bowen", "Brady", "Bram", "Briar", "Brock", "Brooke", "Bruce",
  "Bruno", "Bryan", "Cade", "Caleb", "Callie", "Calvin", "Camila", "Cara", "Carl", "Carla",
  "Carmen", "Carter", "Casey", "Celia", "Celine", "Chase", "Chloe", "Chris", "Claire", "Clara",
  "Clark", "Cleo", "Clint", "Clyde", "Cody", "Cole", "Colin", "Connie", "Connor", "Cora",
  "Craig", "Cruz", "Cyrus", "Daisy", "Dale", "Damon", "Dana", "Daniel", "Dante", "Daphne",
  "Darcy", "Darius", "David", "Dawn", "Dean", "Delia", "Dennis", "Derek", "Devon", "Diana",
  "Diego", "Dora", "Dorian", "Drew", "Dylan", "Echo", "Eddie", "Eden", "Edgar", "Edith",
  "Edwin", "Elena", "Eli", "Elias", "Elise", "Eliza", "Ella", "Ellie", "Elliot", "Ellis",
  "Elmer", "Eloise", "Elsa", "Elsie", "Elvis", "Ember", "Emery", "Emil", "Emily", "Emma",
  "Emmett", "Enzo", "Eric", "Erica", "Erin", "Ernie", "Esme", "Estelle", "Ethan", "Eva",
  "Evan", "Eve", "Evelyn", "Everett", "Ezra", "Faith", "Faye", "Felix", "Fern", "Finn",
  "Fiona", "Flora", "Floyd", "Flynn", "Ford", "Forest", "Frank", "Freda", "Freya", "Gabe",
  "Gail", "Gavin", "Gemma", "Gene", "George", "Gia", "Gideon", "Gina", "Glen", "Gloria",
  "Gordon", "Grace", "Grady", "Graham", "Grant", "Greta", "Gwen", "Hailey", "Haley", "Hank",
  "Hanna", "Hannah", "Hans", "Hardy", "Harley", "Harper", "Harry", "Harvey", "Haven", "Hazel",
  "Heath", "Hector", "Heidi", "Helen", "Helena", "Henry", "Holly", "Homer", "Hope", "Hudson",
  "Hugh", "Hugo", "Hunter", "Ian", "Ida", "Iggy", "Imogen", "Ines", "Ingrid", "Ira",
  "Irene", "Iris", "Isaac", "Isabel", "Isla", "Ivan", "Ivy", "Jack", "Jacob", "Jade",
  "Jaden", "Jake", "James", "Jamie", "Jane", "Janet", "Jared", "Jason", "Jasper", "Jay",
  "Jayden", "Jean", "Jenna", "Jenny", "Jeremy", "Jerry", "Jesse", "Jillian", "Jimmy", "Joanna",
  "Jodie", "Joel", "Joey", "Jonah", "Jonas", "Jordan", "Jordi", "Jorge", "Josie", "Joy",
  "Joyce", "Jude", "Judith", "Judy", "Jules", "Julia", "Julian", "Julie", "June", "Juno",
  "Justin", "Kai", "Kaia", "Kara", "Karen", "Karim", "Karl", "Karla", "Kate", "Katie",
  "Kayla", "Keaton", "Keira", "Keith", "Kelly", "Kelvin", "Ken", "Kendra", "Kenji", "Kenny",
  "Kent", "Kerry", "Kevin", "Kian", "Kieran", "Kim", "Kira", "Kirk", "Kit", "Klara",
  "Knox", "Kobe", "Kody", "Kora", "Kurt", "Kyle", "Kylie", "Lacey", "Lana", "Lance",
  "Lane", "Lara", "Larry", "Laura", "Lauren", "Laurie", "Layla", "Leah", "Leila", "Lena",
  "Lennon", "Lenny", "Leo", "Leon", "Leona", "Leroy", "Leslie", "Levi", "Lewis", "Lexi",
  "Liam", "Liana", "Libby", "Lila", "Lillian", "Lily", "Lincoln", "Linda", "Linden", "Linus",
  "Lisa", "Liv", "Livia", "Lloyd", "Logan", "Lola", "London", "Lora", "Loren", "Lori",
  "Lou", "Louie", "Louis", "Louisa", "Louise", "Luca", "Lucas", "Lucia", "Lucian", "Lucie",
  "Lucy", "Luis", "Luka", "Lukas", "Luke", "Luna", "Lydia", "Lyle", "Lyra", "Mabel",
  "Mac", "Macy", "Maddie", "Maddox", "Mae", "Maeve", "Maggie", "Maisie", "Malik", "Mandy",
  "Mara", "Marc", "Marco", "Marcus", "Maren", "Margo", "Margot", "Maria", "Marie", "Marina",
  "Mario", "Marion", "Maris", "Mark", "Marla", "Marley", "Marlon", "Marnie", "Marsha", "Marta",
  "Martha", "Martin", "Marty", "Marvin", "Mary", "Mason", "Mateo", "Matteo", "Matt", "Maud",
  "Maura", "Mavis", "Max", "Maxim", "Maxine", "Maya", "Maysa", "Megan", "Mel", "Melina",
  "Melody", "Meredith", "Merle", "Mia", "Micah", "Mika", "Mike", "Mila", "Milan", "Miles",
  "Millie", "Milo", "Mina", "Mindy", "Mira", "Miriam", "Misty", "Moira", "Molly", "Mona",
  "Monica", "Monroe", "Monte", "Morgan", "Morris", "Moses", "Myles", "Myra", "Nadia", "Nadine",
  "Naomi", "Nash", "Natalia", "Natalie", "Nate", "Nathan", "Neal", "Ned", "Neil", "Nell",
  "Nellie", "Nelson", "Nessa", "Neva", "Nia", "Niamh", "Nick", "Nico", "Nicola", "Nicole",
  "Nigel", "Nika", "Nikki", "Niko", "Nila", "Niles", "Nina", "Noa", "Noah", "Noel",
  "Noelle", "Nola", "Nolan", "Nora", "Norah", "Norma", "Norman", "Nova", "Nyla", "Oakley",
  "Odin", "Olive", "Oliver", "Olivia", "Ollie", "Omar", "Opal", "Ophelia", "Orion", "Orla",
  "Orson", "Oscar", "Otis", "Otto", "Owen", "Paige", "Paloma", "Pam", "Paris", "Parker",
  "Pat", "Patsy", "Patty", "Paul", "Paula", "Pauline", "Pax", "Paxton", "Payton", "Pearl",
  "Pedro", "Peggy", "Penny", "Percy", "Perry", "Pete", "Peter", "Petra", "Philip", "Phoebe",
  "Pierce", "Piper", "Pippa", "Polly", "Poppy", "Porter", "Portia", "Preston", "Priya", "Quentin",
  "Quinn", "Rachel", "Rae", "Rafael", "Rafe", "Raina", "Ralph", "Rami", "Ramon", "Ramona",
  "Randal", "Randy", "Raoul", "Raphael", "Raquel", "Raven", "Ray", "Raya", "Rayna", "Reagan",
  "Reba", "Reece", "Reed", "Reese", "Regan", "Reggie", "Regina", "Reid", "Reina", "Remi",
  "Remy", "Rena", "Rene", "Renee", "Reuben", "Rex", "Rey", "Rhea", "Rhett", "Rhoda",
  "Rhona", "Rhys", "Ria", "Rian", "Riana", "Ric", "Rich", "Rick", "Ricky", "Rico",
  "Rider", "Riley", "Rina", "Rio", "Ripley", "Rita", "River", "Riya", "Roan", "Rob",
  "Robbie", "Robin", "Robyn", "Rocco", "Rocky", "Rod", "Rodney", "Roger", "Rohan", "Roland",
  "Rolf", "Roman", "Rome", "Romeo", "Romy", "Ron", "Rona", "Ronan", "Ronda", "Roni",
  "Ronnie", "Rory", "Rosa", "Rosalie", "Rose", "Rosie", "Ross", "Rowan", "Rowena", "Roxy",
  "Roy", "Royal", "Royce", "Ruben", "Ruby", "Rudy", "Rufus", "Runa", "Rupert", "Russ",
  "Rusty", "Ruth", "Ruthie", "Ryan", "Ryder", "Rylan", "Rylee", "Sabine", "Sable", "Sacha",
  "Sadie", "Sage", "Sal", "Salem", "Sally", "Salma", "Sam", "Sami", "Samir", "Samira",
  "Sammy", "Samson", "Samuel", "Sana", "Sandi", "Sandra", "Sandy", "Sania", "Sanne", "Sasha",
  "Saul", "Savannah", "Sawyer", "Scott", "Scout", "Sean", "Selah", "Selena", "Selene", "Selma",
  "Serena", "Sergio", "Seth", "Shae", "Shane", "Shania", "Shannon", "Shari", "Sharon", "Shaun",
  "Shawn", "Shay", "Shayla", "Shayne", "Shea", "Sheila", "Shelby", "Shelly", "Sheri", "Sherry",
  "Sheryl", "Shiloh", "Shira", "Shirley", "Sia", "Sian", "Sibyl", "Sid", "Sidney", "Sienna",
  "Sierra", "Sigrid", "Silas", "Silvia", "Simona", "Simone", "Simon", "Sina", "Skye", "Skylar",
  "Skyler", "Sloan", "Sloane", "Sofia", "Sol", "Sonia", "Sonja", "Sonny", "Sonya", "Sophia",
  "Sophie", "Soren", "Sorrel", "Spencer", "Stacey", "Stacy", "Stan", "Star", "Stefan", "Stella",
  "Stephan", "Steph", "Steve", "Steven", "Stevie", "Stewart", "Stone", "Storm", "Stuart", "Sue",
  "Suki", "Sully", "Summer", "Sunny", "Susan", "Susie", "Sutton", "Suzie", "Suzy", "Sven",
  "Sybil", "Sydney", "Sylvia", "Sylvie", "Tabitha", "Tadeo", "Tahlia", "Talia", "Talon", "Tam",
  "Tamara", "Tami", "Tammy", "Tamsin", "Tania", "Tanner", "Tanya", "Tara", "Taryn", "Tasha",
  "Tate", "Tatum", "Tavares", "Tavia", "Taya", "Taylor", "Teagan", "Ted", "Teddy", "Tegan",
  "Teri", "Terra", "Terri", "Terry", "Tess", "Tessa", "Thad", "Thalia", "Thea", "Thelma",
  "Theo", "Theron", "Thomas", "Tia", "Tiana", "Tiara", "Tilda", "Tilly", "Tim", "Timmy",
  "Tina", "Tito", "Titus", "Tobias", "Toby", "Todd", "Tom", "Tomas", "Tommy", "Toni",
  "Tonia", "Tony", "Tonya", "Tori", "Tory", "Trace", "Tracey", "Traci", "Tracy", "Travis",
  "Trent", "Trevor", "Trey", "Tricia", "Trina", "Trinity", "Trish", "Trisha", "Trista", "Tristan",
  "Troy", "Trudi", "Trudy", "Truman", "Tucker", "Tully", "Turner", "Twila", "Ty", "Tyla",
  "Tyler", "Tyra", "Tyrell", "Tyson", "Ulric", "Uma", "Una", "Uri", "Uriah", "Uriel",
  "Ursula", "Val", "Valen", "Valerie", "Van", "Vance", "Vanda", "Vanessa", "Vania", "Vanna",
  "Veda", "Vega", "Velma", "Venice", "Venus", "Vera", "Verna", "Vernon", "Verona", "Vesper",
  "Vesta", "Vic", "Vicki", "Vicky", "Victor", "Vida", "Vienna", "Vigo", "Vikram", "Viktor",
  "Vince", "Viola", "Violet", "Virgil", "Vita", "Vito", "Viv", "Viva", "Vivan", "Vivian",
  "Vivien", "Vlad", "Wade", "Walker", "Wally", "Walt", "Walter", "Wanda", "Ward", "Warren",
  "Watson", "Waylon", "Wayne", "Wells", "Wendy", "Wes", "Wesley", "West", "Weston", "Whitney",
  "Wilbur", "Wilder", "Wiley", "Will", "Willa", "William", "Willie", "Willis", "Willow", "Willy",
  "Wilma", "Wilson", "Winnie", "Winston", "Winter", "Wolf", "Woody", "Wren", "Wyatt", "Wylie",
  "Xander", "Xandra", "Xavier", "Xena", "Xenia", "Ximena", "Yael", "Yahir", "Yara", "Yarden",
  "Yasmin", "Yasmine", "Yates", "Yolanda", "Yona", "Yonah", "Yosef", "Yuki", "Yulia", "Yuna",
  "Yuri", "Yusuf", "Yves", "Yvette", "Yvonne", "Zac", "Zach", "Zack", "Zadie", "Zahir",
  "Zaid", "Zain", "Zaina", "Zaire", "Zander", "Zane", "Zara", "Zaria", "Zavier", "Zayd",
  "Zayn", "Zayne", "Zea", "Zeb", "Zed", "Zeke", "Zelda", "Zelia", "Zella", "Zena",
  "Zenia", "Zephyr", "Zia", "Ziggy", "Zina", "Zion", "Zita", "Ziva", "Zoe", "Zoey",
  "Zola", "Zona", "Zora", "Zoya", "Zuri",
];

function compactSlug(raw: string, maxLen = 18): string {
  const cleaned = sanitizeInline(raw, 80)
    .replace(/^["'「『（(]+|["'」』）)]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || COMMAND_TITLE_RE.test(cleaned) || POLLUTED_TITLE_RE.test(cleaned)) return "";
  // Drop sentence-like prompt dumps (URLs, colons + long prose) so names stay short & crisp
  if (cleaned.includes("http://") || cleaned.includes("https://") || cleaned.length > 48) return "";
  const chars = Array.from(cleaned);
  return chars.length <= maxLen ? cleaned : chars.slice(0, maxLen).join("") + "…";
}

/**
 * Pick a deterministic, human-friendly short English name from `ENGLISH_AGENT_NAMES`
 * given a session seed (e.g. conversationId / threadId / sessionKey / cwd).
 * When `avoidNames` is provided (e.g. names already taken in the room), automatically steps
 * forward through the pool to pick the next unused name with zero collisions!
 */
export function pickEnglishAgentName(seed: string, avoidNames?: Iterable<string>): string {
  const taken = new Set<string>();
  if (avoidNames) {
    for (const raw of avoidNames) {
      const bare = String(raw || "")
        .replace(/^#\d+\s+/, "")
        .trim()
        .toLowerCase();
      if (bare) taken.add(bare);
    }
  }
  const digest = createHash("sha256").update(seed || "agentbridge").digest();
  const startIdx = digest.readUInt32BE(0) % ENGLISH_AGENT_NAMES.length;
  // Use a co-prime stride so adjacent hashes spread evenly across the 600+ name pool
  const stride = 17;
  for (let i = 0; i < ENGLISH_AGENT_NAMES.length; i++) {
    const candidate = ENGLISH_AGENT_NAMES[(startIdx + i * stride) % ENGLISH_AGENT_NAMES.length]!;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  // Extremely unlikely (>600 concurrent peers in one room): append short numeric suffix
  const base = ENGLISH_AGENT_NAMES[startIdx]!;
  for (let n = 2; n < 999; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

function readClaudeExplicitTitle(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  // Prefer explicit env name if user set `-n` or AGENTBRIDGE_CLAUDE_NAME (ignore generic "Claude")
  const explicit = env.AGENTBRIDGE_CLAUDE_NAME?.trim();
  if (explicit && explicit.toLowerCase() !== "claude") {
    return compactSlug(explicit, 20);
  }
  // Respect an explicit Claude `/rename` (`custom-title`) when recent
  try {
    const encoded = cwd.replace(/[/.]/g, "-");
    const projDir = join(homedir(), ".claude", "projects", encoded);
    if (!existsSync(projDir)) return "";
    const files = readdirSync(projDir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => {
        const p = join(projDir, f);
        try {
          return { p, mtime: statSync(p).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { p: string; mtime: number } => x !== null)
      .sort((a, b) => b.mtime - a.mtime);
    const latest = files[0];
    if (!latest || Date.now() - latest.mtime > 15 * 60_000) return "";
    const head = readFileSync(latest.p, "utf-8").slice(0, 16_384);
    for (const line of head.split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as { type?: string; customTitle?: string };
        if (obj.type === "custom-title" && obj.customTitle) {
          const t = compactSlug(obj.customTitle, 16);
          if (t) return t;
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

/**
 * Automatically derive a crisp, short display name when the user did not pass `--name`.
 * - Respects explicit user rename (`AGENTBRIDGE_CLAUDE_NAME` / Claude `/rename`).
 * - Otherwise picks a clean, deterministic English first name from `ENGLISH_AGENT_NAMES`
 *   (600+ names!) seeded by session ID / thread ID / conversation ID so room tags stay short
 *   and memorable (`#01 Maya`, `#02 Felix`, `#03 Iris`).
 */
export function resolveSessionDisplayName(params: {
  agentType: P2PAgentType;
  cwd?: string;
  threadId?: string;
  conversationId?: string;
  sessionKey?: string;
  desktop?: boolean;
  avoidNames?: Iterable<string>;
  env?: NodeJS.ProcessEnv;
}): string {
  const env = params.env ?? process.env;
  const cwd = params.cwd || process.cwd();

  if (params.agentType === "claude") {
    const custom = readClaudeExplicitTitle(cwd, env);
    if (custom) return sanitizeInline(custom, 32);
  }

  // Reject path-traversal strings as seeds while still deriving a clean stable name
  const safeCid =
    params.conversationId && /^[0-9a-f-]{8,64}$/i.test(params.conversationId)
      ? params.conversationId
      : env.ANTIGRAVITY_CONVERSATION_ID && /^[0-9a-f-]{8,64}$/i.test(env.ANTIGRAVITY_CONVERSATION_ID)
        ? env.ANTIGRAVITY_CONVERSATION_ID
        : "";
  const safeTid =
    params.threadId && /^[0-9a-f-]{8,64}$/i.test(params.threadId)
      ? params.threadId
      : env.CODEX_THREAD_ID && /^[0-9a-f-]{8,64}$/i.test(env.CODEX_THREAD_ID)
        ? env.CODEX_THREAD_ID
        : "";
  const safeSid =
    env.AGENTBRIDGE_CLAUDE_SESSION_ID?.trim() ||
    env.CLAUDE_SESSION_ID?.trim() ||
    params.sessionKey?.trim() ||
    "";

  const seed =
    safeCid ||
    safeTid ||
    safeSid ||
    `${params.agentType}:${params.desktop ? "gui" : "cli"}:${cwd}:${process.pid}`;

  return pickEnglishAgentName(seed, params.avoidNames);
}

/**
 * Pure helper to detect whether a Claude Code host command line represents an internal
 * background daemon / PTY host / subagent worker rather than a real interactive Claude session.
 * Background helpers inherit `AGENTBRIDGE_AUTO_JOIN_*` env vars from their parent interactive
 * Claude process and MUST NOT auto-join rooms as phantom peers.
 *
 * NOTE: A claimed `bg-spare` process (where Claude's daemon already handed off a real user
 * interactive session to it and removed its `.claim.sock`) IS a genuine live interactive session
 * (unclaimed spares never launch MCP servers at all), so `--bg-spare` is intentionally NOT
 * blanket-blocked here; instead, same-`sessionKey` takeover deduplication in `p2p-gateway.ts`
 * cleanly retires the superseded old shell process!
 */
export function isClaudeBackgroundSubprocessCommand(cmd: string): boolean {
  const s = String(cmd ?? "").trim();
  if (!s) return false;
  return (
    /(?:^|\s)--bg-pty-host(?:\s|$)/i.test(s) ||
    /\bbg-pty-host\b/i.test(s) ||
    /\bdaemon\s+run\b/i.test(s) ||
    /(?:^|\s)--inherit-permission-mode(?:\s|=|$)/i.test(s) ||
    /(?:^|\s)--agent(?:\s+|=)\S+/i.test(s)
  );
}
