# provjup shell integration for bash, started as `bash --init-file <this file> -i`.
#
# First it loads the files bash itself would have loaded, so the student's shell is unchanged.
# `--init-file` replaces ~/.bashrc, and a login shell (JupyterHub's terminals are) is imitated
# as VS Code's shell integration does. Then it marks each command with two invisible OSC 6973
# sequences, which the terminal view ignores and the server reads (`shell_integration.py`):
#
#   ESC ] 6973 ; provjup ; start ; <folder, base64> BEL     before the command runs (PS0)
#   ESC ] 6973 ; provjup ; end ; <exit> ; <command, base64> BEL     at the next prompt
#
# The command is the line bash saved to its history. When bash saved none (a line starting with
# a space under HISTCONTROL=ignorespace, a repeat under ignoredups, history turned off), the
# command is empty: unknown, never guessed.

if [ -n "${PROVJUP_SHELL_LOGIN-}" ]; then
  builtin unset PROVJUP_SHELL_LOGIN
  if [ -r /etc/profile ]; then . /etc/profile; fi
  if [ -r ~/.bash_profile ]; then . ~/.bash_profile
  elif [ -r ~/.bash_login ]; then . ~/.bash_login
  elif [ -r ~/.profile ]; then . ~/.profile
  fi
elif [ -r ~/.bashrc ]; then
  . ~/.bashrc
fi

if [ -z "${__provjup_loaded-}" ] && builtin command -v base64 >/dev/null 2>&1; then
  __provjup_loaded=1
  __provjup_b64() { builtin printf '%s' "$1" | base64 | tr -d '\n'; }
  __provjup_start() { builtin printf '\033]6973;provjup;start;%s\007' "$(__provjup_b64 "$PWD")"; }
  __provjup_last=$(HISTTIMEFORMAT= builtin history 1)
  __provjup_end() {
    local status=$? entry command=
    entry=$(HISTTIMEFORMAT= builtin history 1)
    if [ "$entry" != "$__provjup_last" ] && [[ $entry =~ ^\ *[0-9]+\*?\ \ (.*)$ ]]; then
      command=${BASH_REMATCH[1]}
    fi
    __provjup_last=$entry
    builtin printf '\033]6973;provjup;end;%s;%s\007' "$status" "$(__provjup_b64 "$command")"
    return "$status"
  }
  PS0="${PS0-}"'$(__provjup_start)'
  PROMPT_COMMAND="__provjup_end${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
