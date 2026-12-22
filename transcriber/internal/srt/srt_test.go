package srt

import (
	"testing"
	"time"
)

func TestFormatNumbersTheSegmentsAndWritesTheirTimes(t *testing.T) {
	got := Format([]Segment{
		{Start: 1500 * time.Millisecond, End: 3 * time.Second, Text: "Hello there."},
		{
			Start: time.Hour + time.Minute + time.Second,
			End:   time.Hour + time.Minute + 2007*time.Millisecond,
			Text:  "Bye",
		},
	})
	want := "1\n00:00:01,500 --> 00:00:03,000\nHello there.\n\n" +
		"2\n01:01:01,000 --> 01:01:02,007\nBye\n\n"
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatLeavesOutSegmentsWithoutText(t *testing.T) {
	got := Format([]Segment{
		{Start: 0, End: time.Second, Text: "  "},
		{Start: time.Second, End: 2 * time.Second, Text: "One"},
		{Start: 2 * time.Second, End: 3 * time.Second, Text: "\n\n"},
		{Start: 3 * time.Second, End: 4 * time.Second, Text: "Two"},
	})
	want := "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:03,000 --> 00:00:04,000\nTwo\n\n"
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatKeepsLineBreaksButNoEmptyLines(t *testing.T) {
	got := Format([]Segment{{End: time.Second, Text: " - Who?\r\n\r\n - Me. \n"}})
	want := "1\n00:00:00,000 --> 00:00:01,000\n- Who?\n- Me.\n\n"
	if got != want {
		t.Errorf("got:\n%q\nwant:\n%q", got, want)
	}
}

func TestFormatRepairsTimesThatCannotBe(t *testing.T) {
	got := Format([]Segment{
		{Start: -time.Second, End: time.Second, Text: "Early"},
		{Start: 5 * time.Second, End: 4 * time.Second, Text: "Backwards"},
	})
	want := "1\n00:00:00,000 --> 00:00:01,000\nEarly\n\n2\n00:00:05,000 --> 00:00:05,000\nBackwards\n\n"
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestFormatOfNothingIsEmpty(t *testing.T) {
	if got := Format(nil); got != "" {
		t.Errorf("got %q, want nothing", got)
	}
}

func TestFormatWritesMoreThanAHundredHours(t *testing.T) {
	got := Format([]Segment{{Start: 100 * time.Hour, End: 100*time.Hour + time.Second, Text: "Late"}})
	want := "1\n100:00:00,000 --> 100:00:01,000\nLate\n\n"
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}
