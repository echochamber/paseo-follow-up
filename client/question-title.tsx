import type { StyleProp, TextStyle } from "react-native";
import { Text } from "./text";
import { RichText } from "./rich-text";
import type { Range } from "../shared/search";
import type { Colors } from "./theme";

/**
 * A question's title with its number after it, small and muted (invariant 254, `a-question-number-stays-quiet`): the
 * one way a surface draws a question's title. The title keeps the surface's own style (bold where it is a heading);
 * the number is a reference, so it never leads and never takes the title's weight. It sits in the title's own line
 * box, so a clamp (`numberOfLines`) drops the number before any of the title, and a screen reader hears the title,
 * then the number. Search hits highlight in both (`marks`: offsets into the title and into the number).
 */
export function QuestionTitle({ question, colors, style, numberOfLines, plain, selectable, accessibilityRole, marks }: {
  question: { id: string; title: string }; colors: Colors; style?: StyleProp<TextStyle>; numberOfLines?: number; plain?: boolean; selectable?: boolean;
  accessibilityRole?: "header" | "text"; marks?: { title?: readonly Range[]; number?: readonly Range[] };
}) {
  const number = <Text style={numberStyle(colors)}>
    {" "}<RichText plain style={numberStyle(colors)} marks={marks?.number?.length ? { ranges: marks.number, colors } : undefined}>{question.id}</RichText>
  </Text>;
  return <RichText plain={plain} selectable={selectable} numberOfLines={numberOfLines} accessibilityRole={accessibilityRole} style={style}
    marks={marks?.title?.length ? { ranges: marks.title, colors } : undefined} trail={number}>{question.title}</RichText>;
}

/** The number's look: the meta line's size and colour, regular weight, digits aligned. */
export const numberStyle = (c: Colors): TextStyle => ({ color: c.foregroundMuted, fontSize: 12, fontWeight: "400", fontVariant: ["tabular-nums"] });

/** The number alone, muted, where a title can't carry it (the question sheet's title bar takes only a string). */
export function QuestionNumber({ id, colors }: { id: string; colors: Colors }) {
  return <Text accessibilityLabel={`Question ${id}`} style={[numberStyle(colors), { lineHeight: 17, marginBottom: -8 }]}>{id}</Text>;
}
