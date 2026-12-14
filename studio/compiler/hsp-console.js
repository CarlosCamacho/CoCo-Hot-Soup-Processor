// Typed input for text-mode programs: `input name` reads one line from the keyboard through the ROM's
// POLCAT and CHROUT vectors ($A000, $A002), echoing what is typed. Backspace deletes, ENTER ends the line.
// The ROM is paged out in graphics programs, so `input` is a text-mode command.

// hsp_input(dst, cap): read a line into dst, keeping at most cap-1 characters, and end it with a NUL.
export function inputAssembly() {
  return [
    '        SECTION .text',
    '        EXPORT  hsp_input',
    'hsp_input',
    '        PSHS    D,X,Y,U,DP',
    '        CLRB',
    '        TFR     B,DP',
    '        LDU     11,S',          // U = the buffer
    '        LDD     13,S',
    '        SUBD    #1',
    '        LEAY    D,U',           // Y = the last place a character may go
    '        LEAX    ,U',            // X = where the next one goes
    'hsp_in_key',
    '        JSR     [$A000]',       // POLCAT: a key in A, or Z set
    '        BEQ     hsp_in_key',
    '        CMPA    #13',
    '        BEQ     hsp_in_end',
    '        CMPA    #8',
    '        BEQ     hsp_in_back',
    '        CMPA    #32',
    '        BLO     hsp_in_key',
    '        CMPA    #126',
    '        BHI     hsp_in_key',
    '        PSHS    Y',
    '        CMPX    ,S++',
    '        BHS     hsp_in_key',    // the line is full
    '        STA     ,X+',
    '        PSHS    X,Y,U',
    '        JSR     [$A002]',
    '        PULS    X,Y,U',
    '        BRA     hsp_in_key',
    'hsp_in_back',
    '        PSHS    U',
    '        CMPX    ,S++',
    '        BLS     hsp_in_key',    // nothing to delete
    '        LEAX    -1,X',
    '        LDA     #8',
    '        PSHS    X,Y,U',
    '        JSR     [$A002]',
    '        PULS    X,Y,U',
    '        BRA     hsp_in_key',
    'hsp_in_end',
    '        CLR     ,X',
    '        LDA     #13',
    '        JSR     [$A002]',
    '        PULS    D,X,Y,U,DP,PC',
    '',
  ].join('\n');
}
