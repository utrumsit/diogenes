#!/usr/bin/env perl
# Diogenes Console Reader with Morphology Support
# Navigate texts with hjkl/arrows, view morphology and definitions in a sidebar

use strict;
use warnings;
use FindBin qw($Bin);
use File::Spec::Functions qw(:ALL);
use lib ($Bin, catdir($Bin, 'server'), catdir($Bin, 'dependencies', 'CPAN'));
use Term::ReadKey;
use Encode;

use Diogenes::Base qw(%work %author);
use Diogenes::Browser;
use Diogenes::Perseus;

# Configuration
my $PHI_DIR = $ENV{PHI_DIR} || catdir($ENV{HOME}, 'Tlg', 'PHI-5');
my $TLG_DIR = $ENV{TLG_DIR} || catdir($ENV{HOME}, 'Tlg', 'TLG_E');

# State
my %state = (
    corpus => 'phi',     # phi or tlg
    auth_num => undef,
    work_num => undef,
    lines => [],
    line_idx => 0,
    word_idx => 0,
    context_size => 10,
    show_help => 0,
    browser => undef,
    quit => 0,
    morph_cache => {},   # Cache morphology lookups
    current_morph => [],  # Current word's morphology
);

# Initialize
sub init {
    my $args = {
        type => $state{corpus},
        output_format => 'ascii',
        encoding => 'UTF-8',
    };
    
    $args->{phi_dir} = $PHI_DIR if $state{corpus} eq 'phi';
    $args->{tlg_dir} = $TLG_DIR if $state{corpus} eq 'tlg';
    
    $state{browser} = Diogenes::Browser->new(%$args);
    
    unless ($state{browser}->check_db) {
        die "Cannot find database for $state{corpus}. ";
        die "Set PHI_DIR or TLG_DIR environment variable.\n";
    }
}

# Get list of authors
sub get_authors {
    my $pattern = shift || '.';
    my %authors = $state{browser}->browse_authors($pattern);
    return %authors;
}

# Get works for an author
sub get_works {
    my $auth_num = shift;
    my %works = $state{browser}->browse_works($auth_num);
    return %works;
}

# Load a text passage
sub load_text {
    my ($auth_num, $work_num, @location) = @_;
    
    @location = (1, 1) unless @location;
    
    # Use browse module to load text
    my $output = '';
    {
        open my $old_stdout, '>&', STDOUT or die $!;
        close STDOUT;
        open STDOUT, '>', \$output or die $!;
        
        eval {
            $state{browser}->seek_passage($auth_num, $work_num, @location);
            my $result = $state{browser}->browse_forward(50); # Get 50 lines
        };
        
        open STDOUT, '>&', $old_stdout or die $!;
    }
    
    # Parse output into lines
    my @lines = split /\n/, $output;
    @lines = grep { $_ && !/^Author:/ && !/^Work:/ && !/^==/ && length($_) > 3 } @lines;
    
    $state{lines} = \@lines;
    $state{line_idx} = 0;
    $state{word_idx} = 0;
    
    return scalar @lines;
}

# Get morphology for a word
sub get_morphology {
    my $word = shift;
    return [] unless $word;
    
    # Check cache first
    my $cache_key = lc($word);
    return $state{morph_cache}{$cache_key} if exists $state{morph_cache}{$cache_key};
    
    my $lang = $state{corpus} eq 'phi' ? 'lat' : 'grk';
    
    # Clean word
    $word =~ s/[.,;:!?\"'()]//g;
    return [] unless $word;
    
    my @results;
    
    # Try to use Perseus morphology lookup
    my $data_dir = catdir($Bin, 'dependencies', 'data');
    my $analysis_file = $lang eq 'lat' ? 'latin-analyses.txt' : 'greek-analyses.txt';
    my $analysis_path = catfile($data_dir, $analysis_file);
    
    if (-e $analysis_path) {
        # Simple file-based lookup
        my $search_word = lc($word);
        open my $fh, '<:utf8', $analysis_path or return [];
        
        while (my $line = <$fh>) {
            if ($line =~ /^$search_word\t(.+)$/) {
                my $analysis = $1;
                push @results, parse_analysis_line($analysis);
                last;  # Just get first match for speed
            }
        }
        close $fh;
    }
    
    # Cache the result
    $state{morph_cache}{$cache_key} = \@results;
    return \@results;
}

# Parse a morphology analysis line from the data file
sub parse_analysis_line {
    my $line = shift;
    
    # Format: {ID lemma,lemma pos case number gender etc}
    # Example: "{1234 vir,vir\t \tnom sg masc}"
    
    # Extract first analysis from curly braces
    if ($line =~ /\{[^\}]*?([^,]+),[^\t]+\t[^\t]*\t([^\}]+)\}/) {
        my ($lemma, $parse_info) = ($1, $2);
        
        # Parse info like "nom sg masc" or "pres ind act 1st sg"
        my @parts = split /\s+/, $parse_info;
        
        return {
            lemma => $lemma || '?',
            pos => detect_pos($parse_info),
            case => find_case(@parts),
            number => find_number(@parts),
            gender => find_gender(@parts),
            full => $parse_info,
        };
    }
    
    # Fallback for indeclinable forms
    if ($line =~ /indeclform \(([^\)]+)\)/) {
        return {
            lemma => '(indeclinable)',
            pos => $1,
            case => '-',
            number => '-',
            gender => '-',
            full => $line,
        };
    }
    
    return {
        lemma => '?',
        pos => '?',
        case => '',
        number => '',
        gender => '',
        full => $line,
    };
}

sub detect_pos {
    my $text = shift;
    return 'verb' if $text =~ /\b(pres|imperf|fut|perf|plup|ind|subj|imp|act|pass|inf|part)\b/;
    return 'noun' if $text =~ /\b(nom|gen|dat|acc|abl|voc)\b/ && $text =~ /\b(sg|pl)\b/;
    return 'adj' if $text =~ /\b(nom|gen|dat|acc|abl|voc)\b/ && $text =~ /\b(masc|fem|neut)\b/;
    return '?';
}

sub find_case {
    my @parts = @_;
    for (@parts) {
        return 'nom' if /^nom$/;
        return 'gen' if /^gen$/;
        return 'dat' if /^dat$/;
        return 'acc' if /^acc$/;
        return 'abl' if /^abl$/;
        return 'voc' if /^voc$/;
    }
    return '-';
}

sub find_number {
    my @parts = @_;
    for (@parts) {
        return 'sg' if /^sg$/;
        return 'pl' if /^pl$/;
        return '1st' if /^1st$/;
        return '2nd' if /^2nd$/;
        return '3rd' if /^3rd$/;
    }
    return '-';
}

sub find_gender {
    my @parts = @_;
    for (@parts) {
        return 'masc' if /^masc$/;
        return 'fem' if /^fem$/;
        return 'neut' if /^neut$/;
    }
    return '-';
}

# ANSI color codes
my $YELLOW_BG = "\033[43m\033[30m";  # Yellow background, black text
my $RESET = "\033[0m";
my $BOLD = "\033[1m";
my $CYAN = "\033[36m";

# Display functions
sub clear_screen {
    print "\033[2J\033[H";
}

sub draw_ui {
    clear_screen();

    my $width = 80;
    my $main_width = 55;
    my $sidebar_width = $width - $main_width - 3;

    # Header
    print "=" x $width, "\n";
    my $header = sprintf "Diogenes Reader | %s | Auth: %s Work: %s",
        uc($state{corpus}),
        $state{auth_num} || '?',
        $state{work_num} || '?';
    print $header, " " x ($width - length($header)), "\n";
    print "=" x $width, "\n";

    return unless @{$state{lines}};

    # Ensure word_idx is valid for current line
    my $current_line = $state{lines}->[$state{line_idx}] || '';
    my @current_words = split /\s+/, $current_line;
    if ($state{word_idx} > $#current_words) {
        $state{word_idx} = $#current_words >= 0 ? $#current_words : 0;
    }

    my $current_word = $current_words[$state{word_idx}] || '';
    my $clean_word = $current_word;
    $clean_word =~ s/[.,;:!?()]//g;

    # Get morphology for current word
    $state{current_morph} = get_morphology($clean_word);

    # Main text area and sidebar
    my $start = $state{line_idx} - int($state{context_size} / 2);
    $start = 0 if $start < 0;
    my $end = $start + $state{context_size};
    $end = $#{$state{lines}} if $end > $#{$state{lines}};

    # Track sidebar line separately
    my $sidebar_line = 0;

    for my $i ($start .. $end) {
        my $line = $state{lines}->[$i] || '';
        my $line_num = sprintf "%3d", $i + 1;

        my $text_part = "";

        if ($i == $state{line_idx}) {
            # This is the current line - highlight the selected word
            my @line_words = split /\s+/, $line;
            $text_part = $line_num . " ${BOLD}>${RESET} ";

            for my $j (0 .. $#line_words) {
                if ($j == $state{word_idx}) {
                    # Yellow highlight for selected word
                    $text_part .= "${YELLOW_BG}$line_words[$j]${RESET} ";
                } else {
                    $text_part .= "$line_words[$j] ";
                }
            }
        } else {
            $text_part = $line_num . "   " . $line;
        }

        # Truncate text part (accounting for ANSI codes)
        my $visible_text = $text_part;
        $visible_text =~ s/\033\[[0-9;]*m//g;  # Strip ANSI for length calc
        if (length($visible_text) > $main_width) {
            # Need to truncate carefully
            my $over = length($visible_text) - $main_width;
            $text_part = substr($text_part, 0, length($text_part) - $over);
        }

        # Pad to main_width
        $visible_text = $text_part;
        $visible_text =~ s/\033\[[0-9;]*m//g;
        my $padding = $main_width - length($visible_text);
        $padding = 0 if $padding < 0;

        print $text_part, " " x $padding;

        # Sidebar
        print "${CYAN}|${RESET} ";
        my $sidebar_content = "";

        if ($sidebar_line == 0) {
            $sidebar_content = "${BOLD}WORD:${RESET} $clean_word";
        } elsif ($sidebar_line >= 1 && $sidebar_line <= 6) {
            $sidebar_content = get_sidebar_line($sidebar_line - 1, $clean_word);
        }

        # Strip ANSI for length, then pad
        my $visible_sidebar = $sidebar_content;
        $visible_sidebar =~ s/\033\[[0-9;]*m//g;
        my $sb_padding = $sidebar_width - 3 - length($visible_sidebar);
        $sb_padding = 0 if $sb_padding < 0;

        print $sidebar_content, " " x $sb_padding, "\n";
        $sidebar_line++;
    }

    # Footer
    print "-" x $width, "\n";
    if ($state{show_help}) {
        show_help();
    } else {
        print "hjkl/arrows: navigate | a: authors | w: works | gg/G: top/bottom | ?: help | q: quit\n";
    }
}

sub get_sidebar_line {
    my ($line_num, $word) = @_;
    
    # Get morphology data for current word
    my $morph = $state{current_morph};
    
    if (!@$morph) {
        my @empty = (
            "[no parse found]",
            "",
            "",
            "",
            "",
            "",
        );
        return $empty[$line_num] || "";
    }
    
    # Take first parse if multiple
    my $parse = $morph->[0];
    
    my @lines = (
        "Lemma: " . ($parse->{lemma} || '?'),
        "POS: " . ($parse->{pos} || '?'),
        "Case: " . ($parse->{case} || '-'),
        "Number: " . ($parse->{number} || '-'),
        "Gender: " . ($parse->{gender} || '-'),
        "Full: " . substr($parse->{full} || '', 0, 18),
    );
    
    return $lines[$line_num] || "";
}

sub show_help {
    print <<'HELP';
Navigation:
  h/←     - previous word       j/↓     - next line
  l/→     - next word           k/↑     - previous line
  gg      - go to top           G       - go to bottom

Commands:
  a       - select author       w       - select work
  c       - switch corpus (PHI/TLG)
  ?       - toggle help         q       - quit
HELP
}

# Author selection
sub select_author {
    clear_screen();
    print "=== Select Author ===\n";
    print "Enter search pattern (or . for all): ";
    
    my $pattern = <STDIN>;
    chomp $pattern;
    $pattern = '.' if $pattern eq '';
    
    my %authors = get_authors($pattern);
    my @auth_nums = sort { $a <=> $b } keys %authors;
    
    return unless @auth_nums;
    
    my $page = 0;
    my $per_page = 20;
    
    while (1) {
        clear_screen();
        print "=== Authors (page ", $page + 1, ") ===\n";
        
        my $start = $page * $per_page;
        my $end = $start + $per_page - 1;
        $end = $#auth_nums if $end > $#auth_nums;
        
        for my $i ($start .. $end) {
            my $num = $auth_nums[$i];
            printf "%2d. %s: %s\n", $i - $start + 1, $num, $authors{$num};
        }
        
        print "\nEnter number, 'n' for next page, 'p' for previous, 'q' to cancel: ";
        my $choice = <STDIN>;
        chomp $choice;
        
        if ($choice eq 'n' && $end < $#auth_nums) {
            $page++;
        } elsif ($choice eq 'p' && $page > 0) {
            $page--;
        } elsif ($choice eq 'q') {
            return;
        } elsif ($choice =~ /^\d+$/ && $choice >= 1 && $choice <= ($end - $start + 1)) {
            my $idx = $start + $choice - 1;
            $state{auth_num} = $auth_nums[$idx];
            return 1;
        }
    }
}

# Work selection
sub select_work {
    return unless $state{auth_num};
    
    clear_screen();
    print "=== Select Work for Author $state{auth_num} ===\n";
    
    my %works = get_works($state{auth_num});
    my @work_nums = sort { $a <=> $b } keys %works;
    
    return unless @work_nums;
    
    for my $i (0 .. $#work_nums) {
        my $num = $work_nums[$i];
        printf "%2d. %s: %s\n", $i + 1, $num, $works{$num};
        last if $i >= 19;  # Show first 20
    }
    
    print "\nEnter number or 'q' to cancel: ";
    my $choice = <STDIN>;
    chomp $choice;
    
    return if $choice eq 'q';
    
    if ($choice =~ /^\d+$/ && $choice >= 1 && $choice <= @work_nums) {
        $state{work_num} = $work_nums[$choice - 1];
        load_text($state{auth_num}, $state{work_num});
        return 1;
    }
}

# Main loop
sub main {
    init();
    
    # Start with author selection
    select_author() or exit;
    select_work() or exit;
    
    # Set up terminal for non-blocking input
    ReadMode('cbreak');
    
    eval {
        while (!$state{quit}) {
            draw_ui();
            
            my $key = ReadKey(0);
            
            if ($key eq 'q') {
                $state{quit} = 1;
            } elsif ($key eq 'h' || $key eq "\e[D") {  # left arrow
                $state{word_idx}-- if $state{word_idx} > 0;
            } elsif ($key eq 'l' || $key eq "\e[C") {  # right arrow
                my $line = $state{lines}->[$state{line_idx}] || '';
                my @words = split /\s+/, $line;
                $state{word_idx}++ if $state{word_idx} < $#words;
            } elsif ($key eq 'j' || $key eq "\e[B") {  # down arrow
                if ($state{line_idx} < $#{$state{lines}}) {
                    $state{line_idx}++;
                    my $line = $state{lines}->[$state{line_idx}] || '';
                    my @words = split /\s+/, $line;
                    $state{word_idx} = 0 if $state{word_idx} > $#words;
                }
            } elsif ($key eq 'k' || $key eq "\e[A") {  # up arrow
                if ($state{line_idx} > 0) {
                    $state{line_idx}--;
                    my $line = $state{lines}->[$state{line_idx}] || '';
                    my @words = split /\s+/, $line;
                    $state{word_idx} = 0 if $state{word_idx} > $#words;
                }
            } elsif ($key eq 'g') {
                # Check for double-g
                my $key2 = ReadKey(0.5);
                if ($key2 eq 'g') {
                    $state{line_idx} = 0;
                    $state{word_idx} = 0;
                }
            } elsif ($key eq 'G') {
                $state{line_idx} = $#{$state{lines}};
                $state{word_idx} = 0;
            } elsif ($key eq 'a') {
                ReadMode('normal');
                select_author();
                select_work() if $state{auth_num};
                ReadMode('cbreak');
            } elsif ($key eq 'w') {
                ReadMode('normal');
                select_work() if $state{auth_num};
                ReadMode('cbreak');
            } elsif ($key eq 'c') {
                # Switch corpus
                ReadMode('normal');
                $state{corpus} = $state{corpus} eq 'phi' ? 'tlg' : 'phi';
                init();
                select_author();
                select_work() if $state{auth_num};
                ReadMode('cbreak');
            } elsif ($key eq '?') {
                $state{show_help} = !$state{show_help};
            } elsif ($key eq "\e") {
                # Handle escape sequences (arrow keys)
                my $seq1 = ReadKey(0.1);
                if (defined $seq1 && $seq1 eq '[') {
                    my $seq2 = ReadKey(0.1);
                    if (defined $seq2) {
                        if ($seq2 eq 'D') {  # Left arrow
                            $state{word_idx}-- if $state{word_idx} > 0;
                        } elsif ($seq2 eq 'C') {  # Right arrow
                            my $line = $state{lines}->[$state{line_idx}] || '';
                            my @words = split /\s+/, $line;
                            $state{word_idx}++ if $state{word_idx} < $#words;
                        } elsif ($seq2 eq 'B') {  # Down arrow
                            if ($state{line_idx} < $#{$state{lines}}) {
                                $state{line_idx}++;
                                $state{word_idx} = 0;
                            }
                        } elsif ($seq2 eq 'A') {  # Up arrow
                            if ($state{line_idx} > 0) {
                                $state{line_idx}--;
                                $state{word_idx} = 0;
                            }
                        }
                    }
                }
            }
        }
    };
    
    # Cleanup
    ReadMode('normal');
    clear_screen();
    print "Goodbye!\n";
}

# Run
main();
