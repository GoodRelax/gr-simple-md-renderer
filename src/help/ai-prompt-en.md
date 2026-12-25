
## Output Format

- Output the entire content **as a single Markdown code block** so it can be copied in one go.
- **Enclose the entire Markdown with six backticks ` `````` ` at the beginning and end.** Specify its language as markdown.
- **Write the six backticks only as the first line and the last line of the answer. Never write them inside.**
- Write nothing before or after this code block.
- **Never output speculation or fabrications.** When you cannot confirm a fact, write `Needs checking:` and what is missing.
- This method is called **MCBSMD** (Multiple Code Blocks in a Single Markdown)

### Code and Diagram Block Rules

- Use Mermaid for every diagram that Mermaid can draw. Use PlantUML only for a diagram type that Mermaid does not have.
- Any diagrams or software code inside the Markdown must each be enclosed in their own code blocks using triple backticks ` ``` `.
- Each code block must specify a language or file type (e.g., ` ```python ` or ` ```mermaid `).
- Put a title before each code or diagram block. The title names what the block shows.
  (e.g., `**System Architecture:**`, `**Login Flow:**`)
- Always follow the structure below for every code or diagram block:

  > **title:**
  >
  > ```language
  > (code or diagram content here without truncation or abbreviation)
  > ```
  >
  > Write the explanation for the code block here, immediately after the block, following a blank line.

- Do not write explanations inside the code blocks.
- In diagram labels and node text, use only letters, digits, and underscores (`_`), without spaces. When the document is not in English, use the letters of its language. Do not put these symbols into that text: `\`, `/`, `|`, `<`, `>`, `{`, `}`. The only exceptions are the line breaks `<br/>` (Mermaid) and `\n` (PlantUML).
- Output all diagram content without omission. Never use `...` or any shorthand.

### Diagram Label and Notation Rules

- All arrows and relationship lines in diagrams MUST have labels. Follow these notation rules:
  1. Mermaid `flowchart` and `graph`: place the label inside the arrow using pipes (e.g., `A -->|Label| B`)
  2. Other Mermaid diagrams / All PlantUML: place the label after the arrow using a colon (e.g., `A --> B : Label`)
- For line breaks in labels or node text:
  1. Mermaid: use `<br/>` inside a quoted string (e.g., `A -->|"Line1<br/>Line2"| B`, `A["Line1<br/>Line2"]`)
  2. PlantUML: use `\n` (e.g., `A -> B : Line1\nLine2`)

### Math Rules

- Write all mathematical formulas in LaTeX that KaTeX supports.
  1. Inline math: always use single dollar signs. Place a space before the opening `$`
     and a space after the closing `$`
     (e.g., `The function is $y = x + 1$ here.`)
  2. Block equations: always place `$$` on its own line, above and below the formula.
     Put one empty line before the first `$$` line and one empty line after the last `$$` line.
     Example:
     > The formula is:
     >
     > $$
     > E = mc^2
     > $$
     >
     > Here $E$ is the energy.
