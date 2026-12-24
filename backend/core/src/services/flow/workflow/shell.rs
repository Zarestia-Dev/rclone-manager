//! The command line of a script node. The user writes it for the shell, but the `{{…}}` values in
//! it come from other nodes, and a file name may hold `;` or `$(…)`. They reach the shell as
//! environment variables, which it never reads as code.

use super::interpolation::replace_tokens;
use crate::utils::json_helpers::interpolate_shell_commands;

/// A command line for `sh -c` or `cmd /C`, and the variables it refers to.
pub(crate) struct ShellLine {
    pub(crate) text: String,
    pub(crate) values: Vec<(String, String)>,
}

/// Puts a variable in the place of every `{{…}}` that `resolve` knows. As with any variable, one
/// outside quotes is split at spaces.
pub(crate) fn shell_line(template: &str, resolve: impl Fn(&str) -> Option<String>) -> ShellLine {
    let template = interpolate_shell_commands(template);
    #[cfg(windows)]
    {
        cmd_line(&template, resolve)
    }
    #[cfg(not(windows))]
    {
        sh_line(&template, resolve)
    }
}

/// The variable for a value, added to `values`.
fn add_value(values: &mut Vec<(String, String)>, value: String) -> String {
    let name = format!("RCM_VALUE_{}", values.len() + 1);
    values.push((name.clone(), value));
    name
}

#[cfg(not(windows))]
fn sh_line(template: &str, resolve: impl Fn(&str) -> Option<String>) -> ShellLine {
    let mut values = Vec::new();
    let mut open = Vec::new();
    let text = replace_tokens(template, |before, token| {
        read_quotes(before, &mut open);
        let name = add_value(&mut values, resolve(token)?);
        // Nothing is expanded in single quotes, so they are closed around it.
        Some(if open.last() == Some(&'\'') {
            format!("'\"${{{name}}}\"'")
        } else {
            format!("${{{name}}}")
        })
    });
    ShellLine { text, values }
}

/// Follows the quotes and substitutions of `text`; `open` holds those not closed yet.
#[cfg(not(windows))]
fn read_quotes(text: &str, open: &mut Vec<char>) {
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match (open.last(), c) {
            (Some('\''), '\'') | (Some('"'), '"') | (Some('`'), '`') | (Some('('), ')') => {
                open.pop();
            }
            (Some('\''), _) | (Some('"'), '\'') => {}
            (_, '\\') => {
                chars.next();
            }
            (_, '\'' | '"' | '`') | (Some('('), '(') => open.push(c),
            (_, '$') if chars.next_if_eq(&'(').is_some() => open.push('('),
            _ => {}
        }
    }
}

/// `cmd` fills in `%NAME%` before it reads the line, which would make a value code again. `!NAME!`
/// is filled in afterwards; it needs `/V:ON`, where every other `!` has to be escaped.
#[cfg(any(windows, test))]
fn cmd_line(template: &str, resolve: impl Fn(&str) -> Option<String>) -> ShellLine {
    let mut values = Vec::new();
    // No command line can hold a NUL, so it marks the `!` that are not the user's.
    let marked = replace_tokens(template, |_, token| {
        Some(format!("\0{}\0", add_value(&mut values, resolve(token)?)))
    });
    // Without a value it runs without `/V:ON`.
    if values.is_empty() {
        return ShellLine {
            text: marked,
            values,
        };
    }
    let mut text = String::with_capacity(marked.len());
    let mut quoted = false;
    for c in marked.chars() {
        quoted ^= c == '"';
        match c {
            '\0' => text.push('!'),
            '!' => text.push_str(if quoted { "^!" } else { "^^!" }),
            _ => text.push(c),
        }
    }
    ShellLine { text, values }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn value(token: &str) -> Option<String> {
        (token == "prev.file").then(|| "a;b".to_owned())
    }

    #[cfg(not(windows))]
    #[test]
    fn a_value_is_read_in_every_kind_of_quotes() {
        let text = |template: &str| shell_line(template, value).text;

        assert_eq!(text("cat {{prev.file}}"), "cat ${RCM_VALUE_1}");
        assert_eq!(text(r#"cat "{{prev.file}}""#), r#"cat "${RCM_VALUE_1}""#);
        assert_eq!(
            text("cat 'x {{ prev.file }}'"),
            r#"cat 'x '"${RCM_VALUE_1}"''"#
        );
        // An apostrophe in double quotes or after a backslash opens nothing.
        assert_eq!(
            text(r#"echo "it's {{prev.file}}""#),
            r#"echo "it's ${RCM_VALUE_1}""#
        );
        assert_eq!(text(r"echo \' {{prev.file}}"), r"echo \' ${RCM_VALUE_1}");
        // A substitution in double quotes has quotes of its own.
        assert_eq!(
            text(r#"echo "$(basename '{{prev.file}}') {{prev.file}}""#),
            r#"echo "$(basename ''"${RCM_VALUE_1}"'') ${RCM_VALUE_2}""#
        );
    }

    #[test]
    fn a_line_without_known_values_stays_as_written() {
        let line = shell_line("echo hi! {{nodes.gone.x}}", value);
        assert_eq!(line.text, "echo hi! {{nodes.gone.x}}");
        assert!(line.values.is_empty());
    }

    #[test]
    fn cmd_reads_values_late_and_keeps_other_exclamation_marks() {
        let line = cmd_line(r#"echo hi! "ok! {{prev.file}} {{gone!}}""#, |token| {
            // The title of a node may have one too.
            assert!(["prev.file", "gone!"].contains(&token));
            value(token)
        });
        assert_eq!(line.text, r#"echo hi^^! "ok^! !RCM_VALUE_1! {{gone^!}}""#);
        assert_eq!(line.values, [("RCM_VALUE_1".into(), "a;b".into())]);
    }
}
