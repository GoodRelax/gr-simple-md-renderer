// Spec: 3.3, AT-EVQ-27.
// Summary: The helper shall search the text of src/js for a call that needs a running turn of the page's queue (EventTurn) and is made where none runs.
// Why: The search joins the calls of all files by name, so it also finds a chain that starts after an await, or that leaves the class it started in.
// Why: The search reads names and declared types only, so it does not follow a getter, or a function that a parameter or a field holds, and of a call by a computed name only one that takes the function out of a table (tableOf); a function given to a constructor or to a set...Listener method counts as called outside a turn in its place.
import { parseAst } from "vite";
import type { ESTree } from "vite";
import { isAstNode, parseRuntimeAst } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

export type Source = { name: string; text: string };

/** Summary: The type shall hold one call that is made outside a turn: "from -> to", the line in the file of from, and the chain down to the method that needs the turn. */
export type OutsideCall = { key: string; line: number; chain: string };

/** Summary: The methods that need a turn shall be told as "Class.method". */
export const THROWS_OUTSIDE = ["EventTurn.add"];
// Why: Outside a turn these throw nothing: the mark and the buttons then show at the end of the next turn, which may never come.
export const LATE_OUTSIDE = ["UnsavedMark.askMark", "PaletteButtonRefresh.ask"];

/** Summary: The type shall tell what is known of the turn at one place: inTurn (one runs), outside (none runs), or caller (it is as where the function was called). */
type Turn = "inTurn" | "outside" | "caller";
type Place = { turn: Turn };

type Call = { line: () => number; turn: Turn; targets: () => Fn[] };
/** Summary: The set shall hold the names of all members of a class or of an object written in place, or null when they are not all written there. */
type Members = Set<string | null> | null;
/** Summary: The field siblings shall hold the members of the class or the object that holds the function. */
type Fn = { owner: string; name: string; calls: Call[]; hasOwnQueue: boolean; siblings: Members };

type Scope = { file: string; owner: string; fn: Fn };

const QUEUE_CLASSES = new Set(["EventTurn", "EventDispatcher", "EventTimer"]);

/** Summary: The map shall give the places of the arguments that the browser or a promise calls later, by the name of the function that takes them. */
const CALLS_LATER: Record<string, number[]> = {
  addEventListener: [1],
  setTimeout: [0],
  queueMicrotask: [0],
  requestAnimationFrame: [0],
  requestIdleCallback: [0],
  nextFrame: [0],
  requestFrame: [0],
  idle: [0],
  then: [0, 1],
  catch: [0],
  finally: [0],
};
// Why: What these get is kept and called at a time that the caller does not know.
const KEEPS_FUNCTION = /^set\w*(?:Listener|Teller)$/;
const OBSERVER = /^(?:Mutation|Resize|Intersection)Observer$/;
const TAKES_AWAY = new Set(["removeEventListener", "clearTimeout"]);

// Why: Objects of the browser have methods of these names too, so on a receiver of an unknown type the name says nothing.
const COMMON_NAMES = new Set(
  "add ask clear close draw entry follow get hide insertAfter insertBlock left offer open ready redo render run save set setText show start stop take text undo write".split(" "),
);

const isFunction = (node: AstNode | null | undefined): node is AstNode & { body: AstNode; params: AstNode[]; async: boolean } =>
  node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";

const childrenOf = (node: AstNode): AstNode[] => Object.values(node).flat().filter(isAstNode);

function descendantsOf(node: AstNode, found: AstNode[] = []): AstNode[] {
  found.push(node);
  for (const child of childrenOf(node)) descendantsOf(child, found);
  return found;
}

/** Summary: The function shall return the expression below brackets and the optional chain. */
function bare(node: AstNode): AstNode {
  return node.type === "ParenthesizedExpression" || node.type === "ChainExpression" ? bare(node.expression) : node;
}

/** Summary: The function shall return the last name of an expression: b for a.b and for b, and null for any other form. */
function lastName(of: AstNode | null): string | null {
  const node = of && bare(of);
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") return node.property.name;
  return null;
}

/** Summary: The function shall return the first name of an expression: a for a.b.c. */
function rootName(of: AstNode): string | null {
  const node = bare(of);
  return node.type === "MemberExpression" ? rootName(node.object) : lastName(node);
}

/** Summary: The function shall return the key of byName for the functions in the objects that a function writes. */
const madeIn = (owner: string, name: string | null) => `object of ${owner}.${name}`;

const isOwnMember = (of: AstNode) => {
  const node = bare(of);
  return node.type === "MemberExpression" && node.object.type === "ThisExpression" && lastName(node) !== null;
};

/**
 * Summary: The function shall tell whether the function ends in a branch, so that no code behind the branch is reached from it.
 * Why: A break or a continue does not count, because the code behind the loop or the switch, or the next round, still runs.
 */
function isEnding(branch: AstNode[]): boolean {
  return branch.some((node) => node.type === "ReturnStatement" || node.type === "ThrowStatement" || (node.type === "BlockStatement" && isEnding(node.body)));
}

function membersOf(nodes: AstNode[]): Members {
  if (nodes.some((node) => node.type === "SpreadElement")) return null;
  return new Set(nodes.map((node) => ("key" in node ? lastName(node.key as AstNode) : null)));
}

/** Summary: The class shall hold a list for each key. */
class Lists<Item> {
  lists = new Map<string, Item[]>();
  add(key: string, item: Item) {
    const list = this.lists.get(key);
    if (list) list.push(item);
    else this.lists.set(key, [item]);
  }
  at(key: string): Item[] {
    return this.lists.get(key) ?? [];
  }
}

// Section: what the types tell

// Why: These hold the members of the type they are given.
const SAME_MEMBERS = new Set(["NonNullable", "Omit", "Partial", "Pick", "Readonly", "Required"]);
const FORM_MARK = "form:";
// Why: A part of a constant such as CONFIG holds texts and numbers, and its functions only put a text together, so it counts as a type that src/js does not define.
const CONSTANT_NAME = /^[A-Z][A-Z0-9_]*$/;
const CONSTANT_TYPE = "(constant)";

/** Summary: The function shall return the names of the types that a variable, a parameter or a field is declared with, without those of a function type, and a type that only lists its members as "form:" with the members that every object of it has. */
function typeNamesOf(annotation: AstNode | null | undefined): string[] {
  if (!annotation) return [];
  if (annotation.type === "TSTypeAnnotation" || annotation.type === "TSParenthesizedType") return typeNamesOf(annotation.typeAnnotation);
  if (annotation.type === "TSUnionType" || annotation.type === "TSIntersectionType") return annotation.types.flatMap(typeNamesOf);
  if (annotation.type === "TSTypeLiteral") return [formOf(annotation.members)];
  if (annotation.type !== "TSTypeReference" || annotation.typeName.type !== "Identifier") return [];
  const { name } = annotation.typeName;
  return SAME_MEMBERS.has(name) ? typeNamesOf(annotation.typeArguments?.params[0]) : [name];
}

function formOf(members: AstNode[]): string {
  const isRequired = (member: AstNode) => (member.type === "TSPropertySignature" || member.type === "TSMethodSignature") && !member.optional;
  return FORM_MARK + members.filter(isRequired).map((member) => lastName((member as AstNode & { key: AstNode }).key)).join(" ");
}

/** Summary: The function shall return each name of a file with the type it is declared with, or with the class that new gives it, or as a part of a constant. */
function declaredTypes(program: AstNode): [name: string, type: string][] {
  const typed = (name: AstNode | null, types: string[]) => types.map((type): [string, string] => [lastName(name) ?? "", type]);
  const made = (value: AstNode | null) => {
    if (value?.type === "NewExpression") return [lastName(value.callee) ?? ""];
    return value?.type === "MemberExpression" && CONSTANT_NAME.test(rootName(value) ?? "") ? [CONSTANT_TYPE] : [];
  };
  return descendantsOf(program).flatMap((node) => {
    if (node.type === "Identifier") return typed(node, typeNamesOf(node.typeAnnotation));
    if (node.type === "PropertyDefinition" || node.type === "TSPropertySignature") return typed(node.key, typeNamesOf(node.typeAnnotation));
    if (node.type === "VariableDeclarator") return typed(node.id, made(node.init));
    if (node.type === "AssignmentExpression") return typed(node.left, made(node.right));
    return [];
  });
}

// Section: the calls of all functions

/** Summary: The class shall hold every function of the sources with the calls it makes. */
export class CallGraph {
  fns: Fn[] = [];
  /** Summary: The keys shall be "Class.method", "file.function" and, for a method of any class or object, ".name". */
  byName = new Lists<Fn>();
  typesOf = new Lists<string>();
  classes = new Set<string>();
  /** Summary: The lists shall give the types that a type of the project is made of. */
  formsOf = new Lists<string>();
  /** Summary: The set shall hold the names of the types that src/js defines, the type parameters too. */
  ownTypes = new Set<string>();
  ownQueues = new Set<string>();
  /** Summary: The lists shall give the keys of byName for the functions in the object that a variable ("file.name") or a field ("Class.name") is made from. */
  tables = new Lists<string>();

  constructor(sources: Source[]) {
    for (const { name, text } of sources) this.readTypes(name, parseAst(text, { lang: "ts" }) as AstNode);
    for (const { name, text } of sources) this.readCalls(name, text);
  }

  readTypes(file: string, program: AstNode) {
    for (const [name, type] of declaredTypes(program)) {
      this.typesOf.add(`${file}.${name}`, type);
      this.typesOf.add(`.${name}`, type);
    }
    for (const node of descendantsOf(program)) {
      if (node.type === "TSTypeAliasDeclaration" || node.type === "TSInterfaceDeclaration") this.ownTypes.add(node.id.name);
      if (node.type === "TSTypeParameter") this.ownTypes.add(lastName(node.name as AstNode) ?? "");
      if (node.type === "TSTypeAliasDeclaration") for (const type of typeNamesOf(node.typeAnnotation)) this.formsOf.add(node.id.name, type);
      if (node.type === "TSInterfaceDeclaration") this.formsOf.add(node.id.name, formOf(node.body.body));
      if (node.type !== "ClassDeclaration" || !node.id) continue;
      const { name } = node.id;
      this.classes.add(name);
      const makesQueue = descendantsOf(node).some((inner) => inner.type === "NewExpression" && lastName(inner.callee) === "EventTurn");
      if (makesQueue) this.ownQueues.add(name);
    }
  }

  /** Summary: The method shall return every function of a table, because the name that picks one is known only when the page runs. */
  tableOf(key: string): Fn[] {
    return this.tables.at(key).flatMap((keyOfMaker) => this.byName.at(keyOfMaker));
  }

  readCalls(file: string, text: string) {
    const lineOf = (node: AstNode) => text.slice(0, node.start).split("\n").length;
    new CallReader(this, file, lineOf).readModule(parseRuntimeAst(text) as AstNode);
  }

  addFn(owner: string, name: string, keys: string[], siblings: Members = null): Fn {
    const fn: Fn = { owner, name, calls: [], hasOwnQueue: this.ownQueues.has(owner), siblings };
    this.fns.push(fn);
    for (const key of keys) this.byName.add(key, fn);
    return fn;
  }

  /**
   * Summary: The method shall return the functions that a call of this name on this receiver may run.
   * Why: The declared type of the receiver tells its class. Where it lists only the members, each class and each object written in place that has them all counts. A type that src/js does not define is one of the browser, whose methods need no turn. Where nothing is known, every method and property of the name counts.
   */
  methodsOf(file: string, receiver: string | null, name: string): Fn[] {
    if (receiver !== null && this.classes.has(receiver)) return this.byName.at(`${receiver}.${name}`);
    const near = this.typesOf.at(`${file}.${receiver}`);
    const types = near.length > 0 ? near : this.typesOf.at(`.${receiver}`);
    const known = types.flatMap((type) => this.typesBelow(type));
    if (known.length === 0 && types.length > 0 && !types.some((type) => this.ownTypes.has(type))) return [];
    if (known.length === 0) return COMMON_NAMES.has(name) ? [] : this.byName.at(`.${name}`);
    return [...new Set(known.flatMap((type) => (this.classes.has(type) ? this.byName.at(`${type}.${name}`) : this.methodsOfForm(type, name))))];
  }

  /** Summary: The method shall return the classes and the forms that a type stands for, and nothing for a type of the browser. */
  typesBelow(type: string, above: string[] = []): string[] {
    if (this.classes.has(type) || type.startsWith(FORM_MARK)) return [type];
    return above.includes(type) ? [] : this.formsOf.at(type).flatMap((below) => this.typesBelow(below, [...above, type]));
  }

  methodsOfForm(form: string, name: string): Fn[] {
    const required = form.slice(FORM_MARK.length).split(" ").filter((member) => member !== "");
    return this.byName.at(`.${name}`).filter(({ siblings }) => !siblings || required.every((member) => siblings.has(member)));
  }
}

/** Summary: The class shall read the functions and the calls of one file into the graph. */
class CallReader {
  graph: CallGraph;
  file: string;
  lineOf: (node: AstNode) => number;

  constructor(graph: CallGraph, file: string, lineOf: (node: AstNode) => number) {
    this.graph = graph;
    this.file = file;
    this.lineOf = lineOf;
  }

  readModule(program: AstNode) {
    const module = this.graph.addFn(this.file, "(module)", []);
    this.read(program, { file: this.file, owner: this.file, fn: module }, { turn: "outside" });
  }

  /** Summary: The method shall read a function as one of its own, called with this knowledge of the turn. */
  readFunction(node: AstNode, scope: Scope, turn: Turn) {
    if (!isFunction(node)) return this.read(node, scope, { turn });
    const place = { turn };
    for (const param of node.params) this.read(param, scope, place);
    this.read(node.body, scope, place);
  }

  /** Summary: The method shall read a value that a name keeps, so that a call of the name leads into it. */
  readNamed(value: AstNode, scope: Scope, name: string, keys: string[], siblings: Members = null) {
    const fn = this.graph.addFn(scope.owner, name, keys, siblings);
    const inner = { ...scope, fn };
    // Why: The page makes its parts while main.ts runs, before any turn, so a constructor counts as called outside one.
    if (isFunction(value)) this.readFunction(value, inner, name === "constructor" ? "outside" : "caller");
    else if (lastName(value) !== null) this.addReference(value, inner, "caller");
    else this.read(value, inner, { turn: "caller" });
  }

  read(node: AstNode, scope: Scope, place: Place): void {
    switch (node.type) {
      case "AwaitExpression":
        this.read(node.argument, scope, place);
        // Why: What follows an await is started by the browser, also inside a turn that was open before it.
        place.turn = "outside";
        return;
      case "IfStatement":
        this.read(node.test, scope, place);
        return this.readBranches([[node.consequent], node.alternate ? [node.alternate] : []], scope, place);
      case "SwitchStatement":
        this.read(node.discriminant, scope, place);
        return this.readBranches([...node.cases.map((branch) => branch.consequent as AstNode[]), []], scope, place);
      case "ForStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
        return this.readLoop(node, scope, place);
      case "ClassDeclaration":
        return this.readClass(node, { ...scope, owner: node.id?.name ?? scope.owner });
      case "FunctionDeclaration":
        return this.readNamed(node, scope, node.id?.name ?? "", [`${this.file}.${node.id?.name}`, `function ${node.id?.name}`]);
      case "VariableDeclarator":
        return this.readVariable(node, scope, place);
      case "AssignmentExpression":
        return this.readAssignment(node, scope, place);
      case "ObjectExpression":
        return this.readObject(node, scope, place);
      case "NewExpression":
      case "CallExpression":
        return this.readCall(node, scope, place);
      default:
        if (isFunction(node)) return this.readInline(node, scope, place);
        for (const child of childrenOf(node)) this.read(child, scope, place);
    }
  }

  /** Why: A function without a name that is handed to another one (forEach, attemptEach) runs at once, in the same turn. */
  readInline(node: AstNode, scope: Scope, place: Place) {
    this.readFunction(node, scope, place.turn);
  }

  /** Summary: The method shall read each branch from the same place, and know behind them only what holds after every branch that goes on. */
  readBranches(branches: AstNode[][], scope: Scope, place: Place) {
    const ends = branches.map((branch) => {
      const own = { ...place };
      for (const node of branch) this.read(node, scope, own);
      return isEnding(branch) ? place.turn : own.turn;
    });
    if (ends.includes("outside")) place.turn = "outside";
  }

  /** Why: Behind an await in a loop, its start runs again outside the turn. */
  readLoop(node: AstNode, scope: Scope, place: Place) {
    const before = place.turn;
    const readParts = () => {
      for (const child of childrenOf(node)) this.read(child, scope, place);
      if (node.type === "ForOfStatement" && node.await) place.turn = "outside";
    };
    readParts();
    if (place.turn !== before) readParts();
  }

  readClass(node: ESTree.Class, scope: Scope) {
    const siblings = membersOf(node.body.body);
    for (const member of node.body.body) {
      const name = member.type === "MethodDefinition" ? lastName(member.key) : null;
      if (member.type === "MethodDefinition" && name) this.readNamed(member.value, scope, name, [`${scope.owner}.${name}`, `.${name}`], siblings);
    }
  }

  /** Summary: The method shall take a variable that holds a function, an entry of the queue or a list of functions as a name to call. */
  readVariable({ id, init }: AstNode & { type: "VariableDeclarator" }, scope: Scope, place: Place) {
    if (!init) return;
    const name = lastName(id);
    const isList = init.type === "ArrayExpression" && init.elements.some((item) => isFunction(item as AstNode));
    if (name && (isFunction(init) || isList || this.isEntry(init))) return this.readNamed(init, scope, name, [`${this.file}.${name}`]);
    this.keepTable(`${this.file}.${name}`, init, scope);
    this.read(init, scope, place);
  }

  /** Summary: The method shall note for a name which functions write the objects in its value: this one, or a method of the class that the value calls. */
  keepTable(key: string, value: AstNode, scope: Scope) {
    for (const node of descendantsOf(value)) {
      if (node.type === "ObjectExpression") this.graph.tables.add(key, madeIn(scope.owner, scope.fn.name));
      if (node.type === "CallExpression" && isOwnMember(node.callee)) this.graph.tables.add(key, madeIn(scope.owner, lastName(node.callee)));
    }
  }

  readAssignment({ left, right }: AstNode & { type: "AssignmentExpression" }, scope: Scope, place: Place) {
    const name = lastName(left);
    if (isOwnMember(left)) this.keepTable(`${scope.owner}.${name}`, right, scope);
    if (!name || !(isFunction(right) || this.isEntry(right))) return this.read(right, scope, place);
    if (isOwnMember(left)) return this.readNamed(right, scope, name, [`${scope.owner}.${name}`]);
    // Why: This is the handler of a browser object, for example worker.onmessage.
    this.readFunction(right, scope, "outside");
  }

  readObject(node: AstNode & { type: "ObjectExpression" }, scope: Scope, place: Place) {
    const siblings = membersOf(node.properties);
    for (const property of node.properties) {
      const name = property.type === "Property" ? lastName(property.key) : null;
      if (property.type === "Property" && name && this.isCallable(property.value, scope)) this.readNamed(property.value, scope, name, [`.${name}`, madeIn(scope.owner, scope.fn.name)], siblings);
      else this.read(property, scope, place);
    }
  }

  /** Summary: The method shall tell whether a value is a function, an entry of the queue, or the name of a function of this file. */
  isCallable(value: AstNode, scope: Scope): boolean {
    return isFunction(value) || this.isEntry(value) || this.isReference(value, scope);
  }

  isReference(value: AstNode, scope: Scope): boolean {
    return value.type === "Identifier" || isOwnMember(value) ? this.referenced(value, scope).length > 0 : false;
  }

  /** Summary: The method shall return the functions that a name alone stands for: this.name, or a function of this file or of a module. */
  referenced(of: AstNode, scope: Scope): Fn[] {
    const { byName } = this.graph;
    if (isOwnMember(of)) return byName.at(`${scope.owner}.${lastName(of)}`);
    const own = byName.at(`${this.file}.${lastName(of)}`);
    return own.length > 0 ? own : byName.at(`function ${lastName(of)}`);
  }

  addReference(node: AstNode, scope: Scope, turn: Turn) {
    scope.fn.calls.push({ line: () => this.lineOf(node), turn, targets: () => this.referenced(node, scope) });
  }

  receiverOf(call: AstNode): string | null {
    const callee = bare((call as AstNode & { callee: AstNode }).callee);
    return callee.type === "MemberExpression" ? lastName(callee.object) : null;
  }

  /** Summary: The method shall tell whether a call is one of the queue of the page, and not of the queue of its own that a class has. */
  isOnPageQueue(node: AstNode, scope: Scope, names: string[]): boolean {
    if (node.type !== "CallExpression" || !names.includes(lastName(node.callee) ?? "")) return false;
    const receiver = this.receiverOf(node);
    const types = this.graph.typesOf.at(`.${receiver}`);
    return types.includes("EventTurn") && !scope.fn.hasOwnQueue;
  }

  isEntry(node: AstNode): boolean {
    return node.type === "CallExpression" && lastName(node.callee) === "entry" && this.graph.typesOf.at(`.${this.receiverOf(node)}`).includes("EventTurn");
  }

  readCall(node: AstNode & { type: "CallExpression" | "NewExpression" }, scope: Scope, place: Place) {
    const callee = bare(node.callee);
    const name = lastName(callee) ?? "";
    if (callee.type === "MemberExpression") this.read(callee.object, scope, place);
    else if (callee.type !== "Identifier") this.read(callee, scope, place);
    const given = node.arguments as AstNode[];
    if (this.isOnPageQueue(node, scope, ["run", "entry"])) return given.forEach((arg) => this.readFunction(arg, scope, "inTurn"));
    const isOfQueue = this.isOfQueue(node, name);
    // Why: A class with a queue of its own needs no turn of the page for it.
    if (node.type === "CallExpression" && !(isOfQueue && scope.fn.hasOwnQueue)) this.addCall(node, name, scope, place);
    given.forEach((arg, at) => this.readArgument(arg, scope, place, this.turnOfArgument(node, name, at, isOfQueue, place)));
  }

  /** Summary: The method shall tell whether a call goes to a class of the queue, which runs what it gets in a turn. */
  isOfQueue(node: AstNode, name: string): boolean {
    if (node.type === "NewExpression") return QUEUE_CLASSES.has(name);
    const receiver = this.receiverOf(node);
    const near = this.graph.typesOf.at(`${this.file}.${receiver}`);
    return (near.length > 0 ? near : this.graph.typesOf.at(`.${receiver}`)).some((type) => QUEUE_CLASSES.has(type));
  }

  /** Summary: The method shall tell in which turn the function given at a place of a call runs. */
  turnOfArgument(node: AstNode, name: string, at: number, isOfQueue: boolean, place: Place): Turn {
    if (isOfQueue) return "inTurn";
    // Why: A call by a computed name, for example element[on ? "addEventListener" : "removeEventListener"](...), hands a listener to the browser.
    const isKept = node.type === "NewExpression" ? OBSERVER.test(name) || this.graph.classes.has(name) : name === "" || KEEPS_FUNCTION.test(name);
    const isLater = Object.hasOwn(CALLS_LATER, name) && CALLS_LATER[name].includes(at);
    return isKept || isLater ? "outside" : place.turn;
  }

  readArgument(arg: AstNode, scope: Scope, place: Place, turn: Turn) {
    if (isFunction(arg)) return this.readFunction(arg, scope, turn);
    if (this.isReferenceLater(arg)) return this.addReference(arg, scope, turn);
    this.read(arg, scope, place);
  }

  // Why: The functions of the file may stand below the place that names them, so the name is looked up when all are read.
  isReferenceLater(arg: AstNode): boolean {
    return arg.type === "Identifier" || isOwnMember(arg);
  }

  addCall(node: AstNode & { type: "CallExpression" }, name: string, scope: Scope, place: Place) {
    if (name === "") return this.addTableCall(bare(node.callee), scope, place);
    if (TAKES_AWAY.has(name)) return;
    const callee = bare(node.callee);
    const targets = () => {
      if (callee.type === "Identifier" || isOwnMember(callee)) return this.referenced(callee, scope);
      return this.graph.methodsOf(this.file, this.receiverOf(node), name);
    };
    const named = callee.type === "MemberExpression" ? callee.property : callee;
    scope.fn.calls.push({ line: () => this.lineOf(named), turn: place.turn, targets });
  }

  /** Why: The name in the brackets, or the one given to get, is a value, so the call may run any row of the table. */
  addTableCall(callee: AstNode, scope: Scope, place: Place) {
    const isGotten = callee.type === "CallExpression" && lastName(callee.callee) === "get";
    const picked = isGotten ? bare(callee.callee) : callee;
    const table = picked.type === "MemberExpression" ? bare(picked.object) : null;
    if (!table || !(table.type === "Identifier" || isOwnMember(table))) return;
    const key = `${table.type === "Identifier" ? this.file : scope.owner}.${lastName(table)}`;
    scope.fn.calls.push({ line: () => this.lineOf(table), turn: place.turn, targets: () => this.graph.tableOf(key) });
  }
}

// Section: the search

const titleOf = (fn: Fn) => `${fn.owner}.${fn.name}`;

/** Summary: The function shall return each function that needs its caller to run in a turn, with the next function on the way to the method that needs it. */
function needsOf(graph: CallGraph, seeds: string[]): Map<Fn, Fn | null> {
  const needs = new Map<Fn, Fn | null>(seeds.flatMap((seed) => graph.byName.at(seed)).map((fn) => [fn, null]));
  const findNext = (fn: Fn) => fn.calls.filter(({ turn }) => turn === "caller").flatMap(({ targets }) => targets()).find((target) => needs.has(target));
  for (let before = -1; before !== needs.size; ) {
    before = needs.size;
    for (const fn of graph.fns) {
      const next = needs.has(fn) || fn.hasOwnQueue ? undefined : findNext(fn);
      if (next) needs.set(fn, next);
    }
  }
  return needs;
}

function chainFrom(fn: Fn, needs: Map<Fn, Fn | null>): string {
  const next = needs.get(fn);
  return next ? `${titleOf(fn)} -> ${chainFrom(next, needs)}` : titleOf(fn);
}

/**
 * Summary: The function shall return the calls that are made outside a turn of the page and lead to one of the methods that need one, one for each pair of functions.
 * @param needed - THROWS_OUTSIDE or LATE_OUTSIDE
 */
export function callsOutsideTurn(graph: CallGraph, needed: string[]): OutsideCall[] {
  const needs = needsOf(graph, needed);
  const found = new Map<string, OutsideCall>();
  for (const fn of graph.fns) {
    // Why: The steps of a class with a queue of its own run when that queue runs, which no turn of the page waits for.
    const outside = fn.calls.filter(({ turn }) => turn === "outside" || (turn === "caller" && fn.hasOwnQueue));
    for (const { line, targets } of outside) {
      for (const target of targets().filter((of) => needs.has(of))) {
        const key = `${titleOf(fn)} -> ${titleOf(target)}`;
        if (!found.has(key)) found.set(key, { key, line: line(), chain: chainFrom(target, needs) });
      }
    }
  }
  return [...found.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}
